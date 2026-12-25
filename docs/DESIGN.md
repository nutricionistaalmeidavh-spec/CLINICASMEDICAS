# Visual do Plennus (`next/ui`)

Fonte única: `next/ui/src/main.tsx` (tema do Mantine), `next/ui/src/styles.css` e `STATUS` em `next/ui/src/kit/ui.tsx`.

- **Letra:** Work Sans, empacotada no aplicativo. Título em peso 600. Nada menor que 12 px
- **Verde principal:** `#04716C`. Vivo, só enfeite: `#00AFA8`. Menta: `#CFEEDF`
- **Fundo:** `#F3F5F4`. Cartão branco com raio de 16 px. Botão em pílula
- **Texto:** `#14201E`. Secundário: `#4A5754`
- **Vidro:** só no menu e nas laterais. Onde se lê e digita, o fundo é branco
- **Menu:** barra lateral de vidro claro no computador, recolhível, e cada pessoa fica com o seu jeito; embaixo no celular. Nunca fundo escuro
- **Degradê:** o mesmo em todas as telas, inclusive login e primeiro acesso
- **Agenda:** painel do atendimento fixo ao lado no dia; na semana e em tela estreita, por cima. Vaga desmarcada sugere quem está na fila
- **Recepção:** título diz quantos esperam; busca e encaixe no topo; quatro colunas, até Atendidos
- **Registro:** linha do tempo à esquerda, só títulos; tempo, próximo paciente e dados de saúde à direita
- **Ficha:** contato à esquerda, histórico no centro, próximos horários à direita

## Situação do atendimento
Sempre com ícone e palavra; a cor é reforço e é a mesma em todas as telas. Na agenda, a faixa à esquerda mostra a cor do profissional.

| Situação | Fundo |
|---|---|
| Agendado | branco com borda |
| Confirmado | menta |
| Chegou | amarelo |
| Chamado | laranja claro |
| Em atendimento | verde principal |
| Atendido | cinza |
| Faltou, desmarcado | vermelho claro |
