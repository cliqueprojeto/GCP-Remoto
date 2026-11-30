// Lado ACESSADO: mantém este computador disponível pelo seu ID, autentica e compartilha a tela.
(function () {
  'use strict';
  const { PEER_PREFIX, PROTO_VERSION } = GProto;
  const QUALITY_BITRATE = { low: 1_200_000, medium: 3_500_000, high: 8_000_000, max: 20_000_000 };

  const Host = {
    peer: null, status: 'connecting', info: null, settings: null,
    session: null, pending: null, retry: 0, listeners: {},

    on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    emit(ev, ...a) { (this.listeners[ev] || []).forEach(fn => { try { fn(...a); } catch (e) { console.error(e); } }); },
    setStatus(s, detail) { this.status = s; this.emit('status', s, detail); },

    async start() {
      this.info = await gcp.invoke('app:info');
      this.settings = await gcp.invoke('settings:get');
      GProto.hardwareCodecs().catch(() => {});
      gcp.on('files:clip-changed', (paths) => this.onClipFiles(paths));
      gcp.on('xfer:cancel', (tid) => { if (this.session) this.session.transfers.cancel(tid); });
      gcp.on('input:lost', () => {
        const s = this.session;
        if (s) this.controlUnavailable(s, 'A autorização do sistema foi encerrada.');
      });
      this.connectPeer();
      window.addEventListener('online', () => {
        if (!this.peer || this.peer.disconnected || this.peer.destroyed) this.reconnect(0);
      });
    },

    connectPeer() {
      clearTimeout(this._rt);
      this._rt = null;
      const old = this.peer;
      this.peer = null;
      // Um Peer antigo pode continuar transportando a sessão enquanto o ID volta à sinalização.
      if (old !== this.session?.peer) old?.destroy();
      this.setStatus('connecting');
      const peer = new Peer(PEER_PREFIX + this.info.deviceId, GProto.peerOptions(this.settings));
      this.peer = peer;
      this.peerRegistered = false;
      this.signalingRetry = false;
      peer.on('open', () => {
        if (this.peer !== peer) return;
        clearTimeout(this._rt);
        this._rt = null;
        this.peerRegistered = true;
        this.signalingRetry = false;
        this.retry = 0;
        this.setStatus('online');
      });
      peer.on('connection', (conn) => { if (this.peer === peer) this.onConnection(conn); else conn.close(); });
      peer.on('call', (call) => {
        const s = this.session;
        if (this.peer !== peer || !s?.started || !call.metadata || call.metadata.kind !== 'voice' || call.metadata.token !== s.token || call.peer !== s.conn.peer) { call.close(); return; }
        this.voice(s).answer(call);
        gcp.invoke('notice:info', { tone: 'info', icon: 'headset', title: `${s.who.name} quer conversar por voz`, body: 'Você já ouve a pessoa. Para responder, clique em Microfone na faixa da sessão do GCP Remoto.', ms: 10000 });
      });
      peer.on('disconnected', () => {
        if (this.peer === peer && this._rt == null) this.reconnect();
      });
      peer.on('error', (err) => {
        if (this.peer !== peer || err.type === 'peer-unavailable') return;
        if (err.type === 'unavailable-id') {
          this.setStatus('connecting', 'ID em uso, tentando novamente…');
          this.reconnect(5000);
        } else if (GProto.SIGNALING_ERRORS.has(err.type)) {
          this.setStatus('offline', 'Reconectando ao servidor de sinalização…');
          this.reconnect();
        } else console.warn('[host] peer error', err.type, err);
      });
    },

    reconnect(delay) {
      clearTimeout(this._rt);
      const peer = this.peer;
      const d = delay ?? Math.min(30000, 2000 * Math.pow(1.6, this.retry++));
      this._rt = setTimeout(() => {
        this._rt = null;
        if (this.peer !== peer || peer?.open) return;
        if (peer && !peer.destroyed && peer.disconnected && this.peerRegistered && !this.signalingRetry) {
          this.signalingRetry = true;
          peer.reconnect();
        } else this.connectPeer();
      }, d);
    },

    async reloadSettings() {
      const prev = JSON.stringify(this.settings.server) + JSON.stringify(this.settings.turn) + JSON.stringify(this.settings.iceServers);
      this.settings = await gcp.invoke('settings:get');
      this.info = await gcp.invoke('app:info');
      const now = JSON.stringify(this.settings.server) + JSON.stringify(this.settings.turn) + JSON.stringify(this.settings.iceServers);
      if (prev !== now && !this.session) this.connectPeer();
    },

    // ---------- Conexões recebidas ----------
    onConnection(conn) {
      if (conn.label === 'input') {
        // Canal rápido do mouse: sem ordem garantida; movimentos antigos são descartados pelo número de sequência
        conn.on('open', () => {
          const s = this.session;
          if (!s || !conn.metadata || conn.metadata.token !== s.token || conn.peer !== s.conn.peer) { conn.close(); return; }
          if (s.inputConn?.open) { conn.close(); return; }
          s.inputConn = conn; s.lastSeq = 0;
          conn.on('data', (m) => {
            if (!m || m.t !== 'mm' || this.session !== s || s.inputConn !== conn) return;
            if (m.q <= s.lastSeq) return;
            s.lastSeq = m.q;
            this.onSessionMessage(m);
          });
        });
        return;
      }
      if (conn.label === 'files') {
        conn.on('open', () => {
          const s = this.session;
          if (!s || !conn.metadata || conn.metadata.token !== s.token || conn.peer !== s.conn.peer) { conn.close(); return; }
          if (s.filesConn?.open) { conn.close(); return; }
          s.filesConn = conn;
          conn.on('data', (m) => { if (this.session === s && s.filesConn === conn) s.transfers.handle(m); });
          conn.on('close', () => {
            if (s.filesConn === conn) s.transfers.abortIncoming();
          });
        });
        return;
      }
      let attempts = 0, challenge = null, processing = false, greeting = false, terminal = null;
      let authHeartbeat, lastAuthPing;
      const requestId = GDraw.uid();
      const current = () => conn.open && !terminal;
      const reject = (message) => {
        if (!current()) return;
        terminal = message;
        conn.send(message);
        setTimeout(() => conn.close(), 2500);
      };
      const busy = () => reject({ t: 'busy', name: this.settings.displayName });
      const sendHello = async () => {
        if (greeting) return;
        greeting = true;
        try {
          challenge ??= await gcp.invoke('auth:challenge');
          if (current()) conn.send({ t: 'hello', v: PROTO_VERSION, authHeartbeat: true, nonce: challenge.nonce, salt: challenge.salt, name: this.settings.displayName, os: this.info.platform, osLabel: this.info.osLabel });
        } finally { greeting = false; }
      };
      const greet = () => {
        if (!conn.open) return;
        if (terminal) { conn.send(terminal); return; }
        if (processing || this.session?.conn === conn) return;
        if (this.session || this.pending || this.waylandSelection) return busy();
        sendHello().catch(() => conn.close());
      };
      const stop = () => {
        clearTimeout(deadline);
        clearInterval(authHeartbeat);
        if (this.pending === conn) {
          this.pending = null;
          gcp.invoke('notice:dismiss-request', requestId);
        }
        if (this.session?.conn === conn) this.end('O outro lado encerrou a sessão.');
      };
      const deadline = setTimeout(() => { stop(); conn.close(); }, 120000);
      conn.on('open', () => { if (!conn.metadata?.readyHandshake) greet(); });
      conn.on('data', async (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'ready') { greet(); return; }
        if (!current()) return;
        if (msg.t === 'bye') { stop(); conn.close(); return; }
        if (msg.t === 'ping') {
          lastAuthPing = Date.now();
          if (this.session?.conn === conn) this.session.lastMessage = lastAuthPing;
          conn.send({ t: 'pong', ts: msg.ts });
          return;
        }
        if (this.session?.conn === conn) {
          if (this.session.started) this.onSessionMessage(msg);
          return;
        }
        if (msg.t !== 'auth' || processing || !challenge) return;
        if (this.session || this.pending || this.waylandSelection) return busy();
        processing = true;
        this.pending = conn;
        if (msg.authHeartbeat) {
          lastAuthPing = Date.now();
          authHeartbeat = setInterval(() => {
            if (Date.now() - lastAuthPing > 12000) { stop(); conn.close(); }
          }, 2000);
        }
        try {
          const who = { name: String(msg.name || 'Desconhecido').slice(0, 60), os: msg.os, osLabel: msg.osLabel };
          const res = msg.request ? { ok: true, kind: 'request' }
            : await gcp.invoke('auth:check', challenge.nonce, String(msg.proof || ''));
          if (!current() || this.pending !== conn) return;
          if (!res.ok) {
            attempts++;
            const failure = { t: 'auth-fail', reason: res.locked ? `Muitas tentativas. Aguarde ${res.locked}s.` : 'Senha incorreta.', locked: res.locked || 0 };
            if (attempts >= 3 || res.locked) reject(failure);
            else { challenge = null; conn.send(failure); await sendHello(); }
            return;
          }
          const perms = res.kind === 'request' || this.settings.security.askEvenWithPassword
            ? await this.askPermission(who, res.kind !== 'request', requestId) : this.defaultPerms();
          if (!current() || this.pending !== conn) return;
          if (!perms) return reject({ t: 'denied' });
          clearTimeout(deadline);
          this.pending = null;
          await this.accept(conn, who, perms, res.kind);
        } catch (err) {
          if (this.session?.conn === conn) this.failSession(this.session, err.message);
          else reject({ t: 'error', message: err.message });
        } finally {
          processing = false;
          clearInterval(authHeartbeat);
          if (this.pending === conn) this.pending = null;
        }
      });
      conn.on('close', stop);
      conn.on('error', () => { stop(); conn.close(); });
    },

    defaultPerms() {
      const s = this.settings.security;
      return { control: s.allowControl, files: s.allowFileTransfer, clipboard: s.allowClipboard, drawing: s.allowDrawing };
    },

    // Janela de notificação premium, sempre por cima, mesmo com o app na bandeja
    askPermission(who, hasPassword, id) { return gcp.invoke('notice:request', { id, who, hasPassword, wayland: this.info.wayland, perms: this.defaultPerms(), timeout: 45 }); },

    // ---------- Início da sessão ----------
    async accept(conn, who, perms, kind) {
      const token = GDraw.uid() + GDraw.uid();
      const s = this.session = {
        conn, peer: this.peer, who, perms, kind, token, since: Date.now(), call: null, stream: null, filesConn: null,
        screens: [], screen: null, lastClip: null, paused: false,
        quality: { ...this.settings.session }
      };
      s.transfers = new GProto.Transfers({
        getConn: () => s.filesConn,
        canReceive: () => s.perms.files,
        acceptDest: true,
        onProgress: (p) => { this.emit('xfer', p); if (p.dir === 'in') gcp.invoke('notice:progress', p.tid, GProto.progressNotice(p, who.name, 'host')); },
        onDone: (offer, paths) => {
          if (offer.purpose === 'clip') s.ignoreClip = paths.join('|');
          if (offer.purpose === 'clip' && offer.pasteAfter && s.perms.control) {
            setTimeout(() => { if (this.session === s && s.perms.control) gcp.send('input:event', { t: 'combo', codes: [this.info.platform === 'darwin' ? 'MetaLeft' : 'ControlLeft', 'KeyV'] }); }, 150);
          } else if (offer.purpose !== 'clip') {
            gcp.invoke('notify', 'Arquivos recebidos', `${paths.length} item(ns) de ${who.name}`);
          }
        },
        onError: (e) => this.emit('toast', e.message, 'error')
      });
      s.startTimer = setTimeout(() => this.failSession(s, 'O compartilhamento de tela não foi confirmado a tempo.'), 120000);
      conn.send({ t: 'sharing', wayland: this.info.wayland });
      if (!this.info.wayland) {
        s.screens = await gcp.invoke('screens:list').catch(() => []);
        s.screen = s.screens[0] || null;
      }
      if (this.session !== s) return;
      const stream = await this.capture(s.screen);
      if (this.session !== s) { stream.getTracks().forEach(t => t.stop()); return; }
      this.setStream(s, stream);
      if (perms.control) {
        try { await this.prepareControl(s); }
        catch (err) { this.controlUnavailable(s, err.message); }
      }
      if (this.session !== s) return;
      const effects = await gcp.invoke('effects:get');
      if (this.session !== s) return;
      conn.send({
        t: 'accepted', token, perms, kind,
        screens: s.screens.map(x => ({ id: x.id, name: x.name, width: x.width, height: x.height })),
        screen: s.screen && s.screen.id, os: this.info.platform, osLabel: this.info.osLabel, name: this.settings.displayName,
        effects, wayland: this.info.wayland
      });
      if (s.controlError) conn.send({ t: 'notice', message: s.controlError });
      const maxKbps = Math.round((QUALITY_BITRATE[s.quality.quality] || QUALITY_BITRATE.high) / 1000);
      s.call = s.peer.call(conn.peer, s.stream, { metadata: { token }, sdpTransform: (sdp) => GProto.tuneSdp(sdp, { start: Math.min(4000, maxKbps), min: Math.min(800, maxKbps), max: maxKbps }) });
      if (!s.call) throw new Error('Não foi possível iniciar o vídeo. Aguarde a sinalização voltar e tente novamente.');
      clearTimeout(s.startTimer);
      s.started = true;
      s.stopWatchingData = GProto.watchTransport(conn.peerConnection, () => this.failSession(s, 'O canal de controle foi interrompido.'));
      s.lastMessage = Date.now();
      s.heartbeat = setInterval(() => {
        if (Date.now() - s.lastMessage > GProto.HEARTBEAT_TIMEOUT) this.end('O computador remoto parou de responder.');
      }, 2000);
      this.preferCodec(s);
      s.call.on('close', () => { if (this.session === s) this.end('Transmissão encerrada.'); });
      s.call.on('error', () => this.failSession(s, 'Falha na conexão de vídeo.'));
      this.watchCall(s);
      gcp.invoke('overlay:session', { name: who.name, since: s.since });
      if (s.screen) gcp.invoke('overlay:display', s.screen.displayId);
      gcp.invoke('tray:status', `sessão ativa com ${who.name}`);
      s.clipTimer = setInterval(() => this.pollClipboard(), 900);
      s.clipBaseline = false;
      gcp.invoke('files:clip-watch', true);
      gcp.invoke('notice:info', { tone: 'ok', icon: 'remote', title: 'Sessão remota iniciada', body: `${who.name} está acessando este computador.`, meta: [who.osLabel || GProto.osName(who.os), kind === 'permanent' ? 'senha fixa' : kind === 'request' ? 'aceito por você' : 'senha da sessão'] });
      this.emit('session', s);
    },

    failSession(s, message) {
      if (this.session !== s) return;
      try { if (s.conn.open) s.conn.send({ t: 'error', message }); } catch (_) {}
      this.emit('toast', message, 'error');
      this.end(message, false);
    },

    async prepareControl(s, revision = s.controlRevision) {
      if (this.info.wayland) {
        await gcp.invoke('notice:info', { tone: 'info', icon: 'mouse', title: 'Permitir o controle remoto', body: 'Confirme o mouse e o teclado e selecione a mesma tela inteira que acabou de compartilhar.' });
      }
      if (this.session === s && s.controlRevision === revision) await gcp.invoke('input:prepare');
    },

    controlUnavailable(s, reason) {
      if (this.session !== s) return;
      s.perms.control = false;
      s.controlError = 'Controle remoto indisponível: ' + reason;
      this.emit('toast', s.controlError, 'error');
      if (s.started) {
        s.conn.send({ t: 'perms', perms: s.perms });
        s.conn.send({ t: 'notice', message: s.controlError });
        this.emit('perms', s.perms);
      }
    },

    async selectWaylandStream() {
      const selection = this.waylandSelection;
      if (!selection || selection.stream || selection.requested) throw new Error('Seleção de tela indisponível');
      selection.requested = true;
      selection.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    },

    setStream(s, stream) {
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') {
        stream.getTracks().forEach(t => t.stop());
        throw new Error('A captura não forneceu uma faixa de vídeo.');
      }
      s.stream = stream;
      track.addEventListener('ended', () => {
        if (s.stream === stream) this.failSession(s, 'O sistema encerrou o compartilhamento de tela.');
      }, { once: true });
    },

    async capture(screen, withAudio = true) {
      const q = this.session ? this.session.quality : this.settings.session;
      const audio = withAudio && this.info.platform === 'win32';
      const fps = Number(q.fps) || 30;
      let maxW = 7680, maxH = 4320;
      if (q.resolution && q.resolution !== 'auto') [maxW, maxH] = q.resolution.split('x').map(Number);
      let stream;
      if (this.info.wayland) {
        const selection = this.waylandSelection = {};
        try {
          await gcp.invoke('capture:wayland');
          stream = selection.stream;
          if (!stream) throw new Error('Escolha uma tela inteira no seletor do sistema.');
          await stream.getVideoTracks()[0]?.applyConstraints({ frameRate: { max: fps }, width: { max: maxW }, height: { max: maxH } }).catch(() => {});
        } finally { this.waylandSelection = null; }
      } else try {
        // Captura direta (funciona com a janela oculta na bandeja, sem clique do usuário)
        const mandatory = { chromeMediaSource: 'desktop', maxWidth: maxW, maxHeight: maxH, maxFrameRate: fps, minFrameRate: Math.min(5, fps) };
        if (screen && screen.id) mandatory.chromeMediaSourceId = screen.id;
        stream = await navigator.mediaDevices.getUserMedia({
          audio: audio ? { mandatory: { chromeMediaSource: 'desktop' } } : false,
          video: { mandatory }
        });
      } catch (err) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: screen && screen.id, maxWidth: maxW, maxHeight: maxH, maxFrameRate: fps } } });
        } catch (_) {
          const video = { frameRate: { ideal: fps, max: fps }, width: { max: maxW }, height: { max: maxH } };
          await gcp.invoke('capture:select', screen && screen.id, audio);
          stream = await navigator.mediaDevices.getDisplayMedia({ video, audio });
        }
      }
      const vt = stream.getVideoTracks()[0];
      // Perfil "velocidade": mantém a fluidez e reduz a nitidez quando a rede aperta (como TeamViewer/AnyDesk)
      if (vt) vt.contentHint = (q.profile || 'speed') === 'quality' ? 'detail' : 'motion';
      return stream;
    },

    // Codificação por hardware quando disponível (H.264), senão VP8 (o mais leve em software).
    preferCodec(s) {
      const pc = s.call && s.call.peerConnection;
      if (!pc || !window.RTCRtpSender || !RTCRtpSender.getCapabilities) return;
      const pick = async () => {
        const caps = RTCRtpSender.getCapabilities('video');
        if (!caps) return;
        const want = (s.quality.codec || 'auto');
        let order = ['H264', 'VP8', 'VP9', 'AV1'];
        if (want === 'auto' && this.info.wayland) order = ['VP8', 'H264', 'VP9', 'AV1'];
        else if (want === 'auto') {
          const hw = await GProto.hardwareCodecs().catch(() => ({}));
          order = hw.H264 ? ['H264', 'VP8', 'VP9', 'AV1'] : hw.VP9 ? ['VP9', 'VP8', 'H264', 'AV1'] : ['VP8', 'H264', 'VP9', 'AV1'];
        } else order = [want.toUpperCase(), ...order.filter(c => c !== want.toUpperCase())];
        const rank = (c) => { const n = c.mimeType.split('/')[1].toUpperCase(); const i = order.indexOf(n); return i < 0 ? 99 : i; };
        const codecs = caps.codecs.slice().sort((a, b) => rank(a) - rank(b));
        for (const t of pc.getTransceivers()) {
          if (t.sender && t.sender.track && t.sender.track.kind === 'video' && t.setCodecPreferences) { try { t.setCodecPreferences(codecs); } catch (_) {} }
        }
      };
      // precisa acontecer antes da oferta: o PeerJS negocia logo em seguida (evento negotiationneeded)
      try {
        const caps = RTCRtpSender.getCapabilities('video');
        const order = s.quality.codec && s.quality.codec !== 'auto' ? [s.quality.codec.toUpperCase()] : (this.info.wayland ? ['VP8'] : GProto.cachedHw && GProto.cachedHw.H264 ? ['H264'] : GProto.cachedHw && GProto.cachedHw.VP9 ? ['VP9'] : ['VP8']);
        const rank = (c) => (order.includes(c.mimeType.split('/')[1].toUpperCase()) ? 0 : 1);
        const codecs = caps.codecs.slice().sort((a, b) => rank(a) - rank(b));
        for (const t of pc.getTransceivers()) if (t.sender && t.sender.track && t.sender.track.kind === 'video' && t.setCodecPreferences) t.setCodecPreferences(codecs);
      } catch (_) { pick(); }
    },

    watchCall(s) {
      const pc = s.call.peerConnection;
      if (!pc) return;
      s.stopWatchingVideo = GProto.watchTransport(pc, () => this.failSession(s, 'A conexão de vídeo foi interrompida.'));
      pc.addEventListener('connectionstatechange', () => {
        if (pc.connectionState === 'connected' && this.session === s) this.applyBitrate(s);
      });
      s.bitrateTimer = setTimeout(() => this.applyBitrate(s), 1500);
    },

    async applyBitrate(s) {
      const pc = s.call && s.call.peerConnection; if (!pc) return;
      for (const sender of pc.getSenders()) {
        if (!sender.track || sender.track.kind !== 'video') continue;
        const p = sender.getParameters();
        if (!p.encodings || !p.encodings.length) p.encodings = [{}];
        p.encodings[0].maxBitrate = QUALITY_BITRATE[s.quality.quality] || QUALITY_BITRATE.high;
        p.encodings[0].maxFramerate = Number(s.quality.fps) || 30;
        const prof = s.quality.profile || 'speed';
        p.degradationPreference = prof === 'quality' ? 'maintain-resolution' : prof === 'balanced' ? 'balanced' : 'maintain-framerate';
        p.encodings[0].priority = 'high';
        p.encodings[0].networkPriority = 'high';
        try { await sender.setParameters(p); } catch (_) {}
      }
    },

    async replaceStream(s, screen) {
      if (s.replacing) throw new Error('Aguarde a troca de tela atual.');
      s.replacing = true;
      let stream;
      try {
        const old = s.stream;
        stream = await this.capture(screen || s.screen, false);
        if (this.session !== s) return;
        const sender = s.call.peerConnection?.getSenders().find(x => x.track?.kind === 'video');
        const track = stream.getVideoTracks()[0];
        if (!sender || !track || track.readyState !== 'live') throw new Error('Não foi possível trocar a tela compartilhada.');
        await sender.replaceTrack(track);
        if (this.session !== s) return;
        this.setStream(s, stream);
        for (const audio of old.getAudioTracks()) stream.addTrack(audio);
        stream = null;
        if (screen) { s.screen = screen; gcp.invoke('overlay:display', screen.displayId); }
        old.getVideoTracks().forEach(t => t.stop());
        this.applyBitrate(s);
      } finally {
        stream?.getTracks().forEach(t => t.stop());
        s.replacing = false;
      }
    },

    // ---------- Mensagens da sessão ----------
    onSessionMessage(m) {
      const s = this.session; if (!s) return;
      s.lastMessage = Date.now();
      switch (m.t) {
        case 'mm': case 'md': case 'mu': case 'wh': case 'kd': case 'ku': case 'type': case 'combo': case 'release':
          if (!s.perms.control || s.paused) return;
          if (m.x != null) m.d = s.screen && s.screen.displayId;
          gcp.send('input:event', m);
          break;
        case 'draw':
          if (s.perms.drawing) gcp.send('overlay:op', { ...m.op, by: 'remote' });
          break;
        case 'chat':
          this.emit('chat', { from: s.who.name, text: String(m.text || '').slice(0, 4000), me: false });
          break;
        case 'clip':
          if (s.perms.clipboard && typeof m.text === 'string') { s.lastClip = m.text; gcp.invoke('clipboard:write', m.text); }
          break;
        case 'quality':
          s.quality = { ...s.quality, ...m.q };
          if (m.q.profile) { const vt = s.stream && s.stream.getVideoTracks()[0]; if (vt) vt.contentHint = m.q.profile === 'quality' ? 'detail' : 'motion'; }
          if (this.info.wayland && (m.q.resolution !== undefined || m.q.fps !== undefined)) {
            const [width, height] = /^\d+x\d+$/.test(s.quality.resolution) ? s.quality.resolution.split('x').map(Number) : [7680, 4320];
            s.stream.getVideoTracks()[0]?.applyConstraints({ width: { max: width }, height: { max: height }, frameRate: { max: Number(s.quality.fps) || 30 } }).catch(() => {});
            this.applyBitrate(s);
          } else if (m.q.resolution !== undefined || m.q.fps !== undefined) this.replaceStream(s).catch(() => {});
          else this.applyBitrate(s);
          break;
        case 'screen': {
          const scr = s.screens.find(x => x.id === m.id);
          if (scr) this.replaceStream(s, scr).then(() => s.conn.send({ t: 'screen-changed', id: scr.id })).catch(e => s.conn.send({ t: 'notice', message: e.message }));
          break;
        }
        case 'effects':
          if (s.perms.drawing) gcp.invoke('effects:set', m.patch).then(fx => s.conn.send({ t: 'effects', effects: fx }));
          break;
        case 'fs-list':
          if (!s.perms.files) return s.conn.send({ t: 'fs-list', req: m.req, error: 'Transferência de arquivos não permitida.' });
          gcp.invoke('files:list', m.path || '').then(r => s.conn.send({ t: 'fs-list', req: m.req, ...r }))
            .catch(e => s.conn.send({ t: 'fs-list', req: m.req, error: e.message }));
          break;
        case 'fs-get':
          if (!s.perms.files) return;
          s.transfers.send((m.paths || []).map(String), { purpose: 'send' }).catch(e => s.conn.send({ t: 'notice', message: e.message }));
          break;
        case 'clip-get':
          if (s.perms.files && s.clipPaths && s.clipPaths.length) s.transfers.send(s.clipPaths, { purpose: 'clip' }).catch(e => s.conn.send({ t: 'notice', message: e.message }));
          break;
      }
    },

    async pollClipboard() {
      const s = this.session; if (!s || !s.perms.clipboard || s.polling) return;
      s.polling = true;
      try {
        const text = await gcp.invoke('clipboard:read');
        if (this.session === s && text && text !== s.lastClip) { s.lastClip = text; if (text.length < 1_000_000) s.conn.send({ t: 'clip', text }); }
      } finally { s.polling = false; }
    },

    // Arquivos copiados neste computador (qualquer forma de copiar) ficam disponíveis para colar do outro lado
    async onClipFiles(paths) {
      const s = this.session; if (!s) return;
      const key = paths.join('|');
      if (!s.clipBaseline) { s.clipBaseline = true; s.lastClipFiles = key; return; } // o que já estava copiado antes da sessão não é enviado
      if (key === s.lastClipFiles) return;
      s.lastClipFiles = key;
      if (!paths.length || key === s.ignoreClip || !s.perms.files) return;
      const scan = await gcp.invoke('files:scan', paths);
      if (this.session !== s) return;
      s.clipPaths = paths;
      s.conn.send({ t: 'clip-files', count: scan.items.filter(i => !i.dir).length, total: scan.total, top: scan.top.slice(0, 20) });
    },

    async checkClipboardFiles() {
      const s = this.session; if (!s || !s.perms.files || !s.filesConn) return;
      const paths = await gcp.invoke('files:clipboard-read');
      const key = paths.join('|');
      if (!paths.length || key === s.lastClipFiles) return;
      s.lastClipFiles = key;
      s.transfers.send(paths, { purpose: 'clip' }).catch(() => {});
    },

    voice(s) {
      s = s || this.session; if (!s) return null;
      if (s.voiceObj) return s.voiceObj;
      s.voiceObj = new GVoice.Voice({
        peer: this.peer, remotePeerId: () => s.conn.peer, token: () => s.token,
        audio: () => this.settings.audio || {},
        onState: (st) => this.emit('voice', st),
        onLevel: (l) => this.emit('voice-level', l),
        onRemoteLevel: (l) => this.emit('voice-remote', l)
      });
      return s.voiceObj;
    },

    async setPerm(name, val) {
      const s = this.session;
      if (!s) return;
      if (name === 'control') {
        if (!val) s.perms.control = false;
        const revision = s.controlRevision = (s.controlRevision || 0) + 1;
        try {
          if (val) await this.prepareControl(s);
          else await gcp.invoke('input:close');
        }
        catch (err) {
          if (s.controlRevision === revision) this.controlUnavailable(s, err.message);
          return;
        }
        if (this.session !== s || s.controlRevision !== revision) return;
      }
      s.perms[name] = val;
      s.conn.send({ t: 'perms', perms: s.perms });
    },

    sendChat(text) {
      const s = this.session; if (!s || !text) return;
      s.conn.send({ t: 'chat', text });
      this.emit('chat', { from: 'Você', text, me: true });
    },

    async sendFiles(paths) {
      const s = this.session; if (!s || !s.filesConn) throw new Error('Sessão sem canal de arquivos');
      return s.transfers.send(paths, { purpose: 'send' });
    },

    end(reason, notifyPeer = true) {
      const s = this.session; if (!s) return;
      this.session = null;
      clearInterval(s.clipTimer);
      clearInterval(s.heartbeat);
      clearTimeout(s.startTimer);
      clearTimeout(s.bitrateTimer);
      s.stopWatchingVideo?.();
      s.stopWatchingData?.();
      s.transfers.abortIncoming();
      if (s.voiceObj) s.voiceObj.end();
      gcp.invoke('files:clip-watch', false);
      try { if (notifyPeer && s.conn.open) s.conn.send({ t: 'bye', reason }); } catch (_) {}
      setTimeout(() => {
        s.conn.close();
        s.filesConn?.close();
        if (s.peer !== this.peer) s.peer.destroy();
      }, 300);
      try { s.call && s.call.close(); } catch (_) {}
      try { s.inputConn && s.inputConn.close(); } catch (_) {}
      s.stream && s.stream.getTracks().forEach(t => t.stop());
      gcp.invoke('input:close');
      gcp.invoke('overlay:session', null);
      gcp.invoke('tray:status', 'pronto para conexões');
      if (!this.peer?.open) this.reconnect(0);
      if (!s.started) return;
      gcp.invoke('pw:session-ended');
      const sec = Math.floor((Date.now() - s.since) / 1000);
      const dur = `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      gcp.invoke('notice:info', { tone: 'warn', title: 'Sessão desconectada', body: reason || 'A sessão remota foi encerrada.', meta: [`com ${s.who.name}`, `duração ${dur}`], ms: 9000 });
      this.emit('session-end', reason);
    }
  };

  window.Host = Host;
})();
