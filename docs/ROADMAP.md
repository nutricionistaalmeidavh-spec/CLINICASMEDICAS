# Roadmap do sistema para clínicas

`[x]` quer dizer código com teste automático. Homologação em Windows, celular e clínica reais é item separado.

## P0: segurança do sistema atual
- [x] Tirar a senha inicial `123`; a clínica cria o administrador na instalação
- [x] Registro finalizado não muda; correção só por adendo com motivo, autor e data
- [x] Perfil "profissional", com profissão e conselho
- [x] Abrir tela por tela com dados fictícios e corrigir as falhas encontradas

## P1: fundação nova (`next/`)
- [x] Servidor local em Node com `node:sqlite` e migrações versionadas
- [x] Migração do banco antigo, com cópia de segurança antes e relatório
- [x] Regras separadas das telas
- [x] Permissão conferida no servidor em cada pedido, com auditoria
- [x] Acesso pelo Wi-Fi com HTTPS e pareamento do aparelho
- [x] Base visual em React: primeiro acesso, login, menu e ajustes
- [x] Testes automáticos de tela
- [x] Dois computadores e um celular (simulado) gravando ao mesmo tempo
- [ ] Homologar no Windows e em celular real
- [ ] Instalador da versão nova

## P2: dia a dia da clínica (`next/`)
- [x] Agenda por profissional e sala, dia e semana, com arrastar, bloqueio e encaixe
- [x] Recorrência: só este, este e os próximos, ou todos
- [x] Regra de falta, retorno e fila de espera
- [x] Recepção: chegada, espera e chamada
- [x] Paciente com responsável, pagador, linha do tempo e anexos
- [x] Importação por CSV e XLSX, com prévia
- [x] Registro clínico com rascunho automático
- [x] Documentos em PDF e consentimentos
- [ ] Um dia real em clínica, sem usar a tela antiga

## Próximos
P3 financeiro e Receita Saúde · P4 módulos por especialidade e fim da tela antiga · P5 WhatsApp e atendimento on-line · P6 venda e licença · P7 diferenciais. Detalhes entram aqui quando cada marco começar.
