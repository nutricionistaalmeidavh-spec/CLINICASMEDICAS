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
- [x] Instalador da versão nova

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

## P3: dinheiro (`next/`)
- [x] Cobrança que nasce do atendimento, falta cobrada pela regra, crédito de quem pagou e não foi atendido
- [x] Pacote de sessões com saldo, validade e aviso de renovação
- [x] Orçamento com aprovação total ou parcial, parcelas e PDF
- [x] Caixa do dia da recepção: a receber, recebido por forma de pagamento, troco, Pix com QR e fechamento
- [x] Financeiro do administrador: resultado do mês, contas a receber, despesas e repasse com período fechado
- [x] Receita Saúde: conferência, pendências de CPF e CSV
- [x] Acesso da recepção: por padrão só caixa do dia e contas a receber. A clínica pode liberar o financeiro inteiro ou por partes. Só o administrador muda, com auditoria e conferência no servidor. Registro clínico nunca entra nessa liberação
- [x] Nota de serviço pela Focus NFe, sem mandar duas vezes se a rede cair
- [x] Estoque com lote, validade e baixa no atendimento
- [ ] Conferir um mês real com a conta feita à mão
- [ ] Passar o CSV no "Analisar arquivo" do e-CAC
- [ ] Emitir nota em homologação com o token de uma clínica

## P4: especialidades que já existiam (`next/`)
- [x] Ficha por profissão, com escala, opções, tabela e mapa
- [x] Médica: anamnese, SOAP, sinais vitais, CID-10, prescrição, exames e gráficos de acompanhamento
- [x] Odontológica: odontograma com dente extranumerário, orçamento a partir dos achados e plano de tratamento
- [x] Avisos por perfil, tarefas do profissional, relatórios com CSV e contatos com texto pronto
- [x] Migração do financeiro, caixa, repasses, estoque, exames, odontograma, orçamentos, contatos e convênios
- [x] O instalador passa a ser o da versão nova. O código antigo fica só para testar a migração
- [ ] Usar um dia inteiro em clínica sem sentir falta da tela antiga

## P5: venda
- [x] Licença pela Central ArtiSys, teste de 14 dias, e nunca para quem já era cliente
- [x] Atualização que pede autorização e guarda cópia do banco antes
- [x] Backup cifrado diário em outra pasta, com aviso quando falha
- [x] Manual, clínica de demonstração, página de venda e texto do anúncio em `docs/venda` (nada publicado)
- [x] Revisão de segurança dos caminhos novos
- [ ] Cadastrar o produto CLINICA na Central e ativar com um código de verdade
- [ ] Revisão jurídica: lista em [LGPD.md](LGPD.md)
- [ ] Publicar página e anúncio

## P6: psicologia e fisioterapia (`next/`)
- [x] Psicologia: avaliação de demanda, evolução, encerramento e material restrito, que nem o acesso emergencial abre
- [x] Fisioterapia: avaliação funcional, mapa corporal, dor, amplitude e força
- [x] Regras dos conselhos de psicologia, fisioterapia, terapia ocupacional, fonoaudiologia e odontologia: [CONSELHOS.md](CONSELHOS.md)
- [ ] Um profissional de cada área usar com dados fictícios e aprovar

## P7: extras (`next/`)
- [x] Acesso de casa: aparelho autorizado, conta liberada, senha e código de uso único
- [x] Pedido de horário pelo paciente, que só entra na agenda quando a recepção aceita
- [x] Confirmação pelo WhatsApp oficial, com resposta do paciente
- [x] Assinatura de PDF com certificado A1
- [x] Fichas de estética, fonoaudiologia, terapia ocupacional e nutrição
- [x] Convênio: guia de consulta e SP/SADT, lote TISS 4.01.00 validado no esquema da ANS e glosa
- [ ] Testar com túnel, número da Meta, certificado ICP-Brasil e portal de uma operadora de verdade

## Ideias que não entraram
Atendimento por vídeo, TISS odontológico, recurso de glosa e carimbo de tempo na assinatura.
