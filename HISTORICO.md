# Histórico de versões

## 1.4.2

- Versão consolidada com as melhorias da série 1.4 no compartilhamento remoto com BigLinux, Manjaro e Arch Linux no KDE Plasma (Wayland).
- O cliente confirma que o canal está pronto antes de receber a resposta de acesso. Isso evita perder o aviso de computador ocupado quando dois pedidos chegam juntos.
- A publicação confere se a tag aponta para o commit que gerou os instaladores testados de Linux, Windows e macOS.

## 1.4.1

- **BigLinux, Manjaro e Arch Linux com KDE Plasma (Wayland):** o compartilhamento abre diretamente o seletor do sistema. Escolha uma tela inteira. Se o aplicativo pedir permissão para controlar mouse e teclado, selecione a mesma tela no segundo pedido.
- A janela de sessão aguarda o primeiro quadro antes de liberar a interação. Se o vídeo não chegar ou o sistema revogar a captura, o aplicativo informa a falha e permite tentar novamente.
- Uma queda temporária no servidor de sinalização pode ser recuperada com a sessão ativa. Se a conexão de vídeo ou de controle for perdida, a sessão é liberada para uma nova tentativa.
- O computador acessado reserva uma sessão por vez desde o pedido de acesso. O aviso é fechado se a pessoa que pediu sair, e abrir o mesmo ID novamente dá foco à janela existente.

## 1.4.0

- macOS: versões para Apple Silicon (M1, M2, M3, M4…) e Intel, em DMG e ZIP, com assinatura local (ad hoc).
- macOS: controle de mouse e teclado, transmissão de tela, conversa por voz, área de transferência de arquivos do Finder (Ctrl+C / Ctrl+V entre computadores), início com o sistema e atualizações pelo GitHub.
- macOS: aviso amigável para liberar Gravação de Tela e Acessibilidade em Ajustes do Sistema, e pedido de permissão do microfone.
- Mac controlando Windows ou Linux: a tecla Cmd funciona como Ctrl (Cmd+C, Cmd+V, Cmd+Z…).
- Compilação automática testa o aplicativo empacotado em Windows, Linux, macOS Apple Silicon e macOS Intel antes de publicar.

## 1.3.0

- Conversa por voz durante a sessão, nos dois sentidos, sem precisar de Google Meet: microfone, headset, fone USB ou Bluetooth e interfaces de áudio, com cancelamento de eco, redução de ruído e ganho automático.
- Privacidade: cada lado só transmite o próprio microfone depois de ligá-lo.
- Indicador discreto de nível ao vivo no ícone do microfone e ponto verde quando o outro lado fala.
- Nova aba Configurações › Áudio: escolha de microfone e alto-falante, ganho do microfone (0 a 200%), volume de quem fala, medidor de nível ao vivo e teste de alto-falante. Dispositivos conectados ou removidos são detectados na hora.
- Desenhos com desvanecimento automático: tempo na tela (1 a 60 s) e duração da animação ajustáveis, em Apresentação e no menu de efeitos da sessão.
- KDE Plasma (Wayland): desenhos, widget e avisos aparecem por cima das janelas sem precisar clicar no ícone do programa, por meio do script oficial de janelas do KWin.
- Barra da sessão em tela cheia: abre ao clicar na aba (não atrapalha guias e botões no topo), ao parar o mouse na aba ou sempre visível; botão para recolher.
- Camada de desenho e widget sempre recebem as configurações ao abrir.

## 1.2.0

- Ctrl+C / Ctrl+V direto: arquivos copiados no computador remoto, de qualquer forma (Ctrl+C, botão direito › Copiar, no Explorer, no Dolphin ou na área de trabalho), ficam prontos para colar com Ctrl+V neste computador. Até 1 GB a cópia começa na hora; acima disso, o programa pergunta antes.
- Janela de progresso sempre visível, mesmo fora da sessão: nome, porcentagem, velocidade, tempo restante e botão Cancelar.
- Ao terminar: "Colar na Área de Trabalho" (coloca os arquivos direto na Área de Trabalho, em qualquer sistema) e "Abrir pasta".
- Transferência de arquivos mais leve: canal de dados bruto, leitura antecipada e gravação em lotes.
- Linux com GNOME, Cinnamon e MATE: arquivos copiados no formato que a área de trabalho desses ambientes reconhece.
- Limpar todos os desenhos agora é Ctrl+0.
- Desenhos sempre por cima de todas as janelas no computador acessado (antes, no Windows, podiam ficar atrás do Explorer, como se fossem pintados na área de trabalho).
- Barra da sessão sem sobreposição dos ícones em janelas estreitas.

## 1.1.0

- Desempenho quase em tempo real: exibição sem buffer de espera (jitter buffer zero), codificação de vídeo por hardware (H.264) quando disponível, perfil "Velocidade" que preserva a fluidez quando a rede aperta e transmissão que já começa em resolução cheia.
- Mouse mais rápido e preciso: canal próprio sem fila de reenvio, até 120 atualizações por segundo, e ponteiro local em forma de ponto, que marca exatamente onde o clique cai sem duplicar a seta do outro computador.
- Destaque amarelo do cursor desligado por padrão durante as sessões (pode ser ligado em Apresentação).
- Teste de conexão em Configurações › Conexão: servidor, tipo de rede, aceleração de vídeo e botão "Aplicar recomendações".
- Atualizações pelo GitHub em Configurações › Geral: frequência da verificação, "Verificar agora" e instalação adaptada a cada sistema, com conferência SHA-256.
- Barra da sessão mostra a codificação em uso (por exemplo, H264 HW).

## 1.0.2

- Instalador do Windows em um clique: instala sem perguntas e abre o programa.
- AppImage que se instala sozinho no menu de aplicativos (Internet) e atualiza a cópia instalada ao abrir uma versão mais nova.
- Linux: janelas voltam ao modo nativo do sistema; modo de compatibilidade X11 opcional.
- Wayland: efeitos de cursor locais desativados (o sistema não informa a posição global do cursor), evitando a camada de tela cheia.
- Registro de diagnóstico e recuperação automática da janela principal.

## 1.0.1

- Atualizações aplicadas com o programa aberto na bandeja: o GCP-Remoto percebe que foi atualizado e reinicia sozinho quando não há sessão em andamento.
- Widget de apresentação em janela própria, que nunca cobre a tela; a camada de desenho deixa os cliques passarem e Esc ou o botão direito devolvem o mouse.
- Linux: janelas pelo X11/XWayland, mais estáveis no KDE Plasma e no GNOME.
- Atalhos simples por padrão: Alt+1 a Alt+8 para as ferramentas, Ctrl+0 para limpar, Ctrl+Alt+S/H/C/W para os efeitos.
- Novo ícone, janela "Apoie o projeto" com PIX e Stripe, e versão exibida no menu da bandeja.

## 1.0.0

Primeira versão pública.

- Acesso remoto entre Windows e Linux, nos dois sentidos, por ID de nove dígitos.
- Senha nova a cada sessão, senha fixa opcional para acesso não supervisionado e janela de aceite com escolha de permissões.
- Favoritos com nome personalizado, ícone, cor e senha salva; conexões rápidas na janela e na bandeja; sessões recentes.
- Controle completo de mouse e teclado, com acentos e símbolos em qualquer layout; combinações de teclas; vários monitores; somente visualização.
- Exibição ajustada, original ou esticada; tamanhos de janela; tela cheia; resolução, quadros por segundo e qualidade ajustáveis.
- Desenho ao vivo, destaque do cursor, anéis de clique, holofote e widget flutuante de ferramentas.
- Transferência de arquivos e pastas com Ctrl+C / Ctrl+V, gerenciador lado a lado e arrastar e soltar.
- Chat, área de transferência sincronizada, captura de tela e atalhos personalizáveis.
- Avisos estilizados de sessão iniciada e desconectada.
- Janela "Apoie o projeto" com PIX e Stripe.
- Pacotes: instalador, portátil e zip para Windows; .deb, .rpm, .pkg.tar.zst e AppImage para Linux.
