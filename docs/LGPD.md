# Privacidade e segurança dos dados

Descreve o que o sistema faz hoje. **Falta a revisão de um advogado**, que precisa ler este documento, os termos de consentimento padrão e o contrato com a clínica.

## Quem é quem
A clínica decide sobre os dados (controladora). Os dados ficam no computador dela: a ArtiSys não recebe cadastro nem prontuário. Se o suporte acessar o computador da clínica, passa a ser operadora, e isso precisa estar em contrato.

## O que sai do computador
| Para onde | O que vai | Quando |
|---|---|---|
| Central ArtiSys | E-mail da compra e um código da instalação | Ao ativar e na conferência da licença |
| GitHub | Pedido de versão nova, sem dado da clínica | Ao procurar atualização |
| Focus NFe | Nome, CPF e valor da nota | Quando alguém emite nota |
| Meta (WhatsApp) | Telefone, primeiro nome, nome da clínica, data e hora | Só para quem autorizou no cadastro |
| Pasta de backup | Tudo, em arquivo cifrado com a senha da clínica | Todo dia, se ligado |

O nome da clínica pode revelar a especialidade. Uma clínica de psicologia, por exemplo, deve pensar nisso antes de ligar o WhatsApp.

## Proteções
- Prontuário, exame, odontograma, anexo e documento cifrados no banco (AES-256-GCM). A chave fica protegida pela conta do Windows.
- Recepção, gestão e administração não leem prontuário. O acesso emergencial pede motivo e senha, dura uma hora e avisa os profissionais.
- Permissão conferida no servidor a cada pedido. Leituras de registro de colega ficam na auditoria.
- Pelo Wi-Fi: HTTPS e aparelho autorizado. De fora: aparelho autorizado, conta liberada, senha e código de uso único.
- Certificado digital e senha são usados na hora e não ficam guardados.

## Limites que a clínica precisa conhecer
- **Nome, CPF, contato, agenda e financeiro não são cifrados no disco.** Só a parte clínica, os anexos e as senhas de serviços são.
- Quem tem a conta do Windows e a pasta do sistema consegue abrir os dados. Use senha no Windows e disco cifrado (BitLocker).
- A assinatura digital usa o certificado, mas não coloca carimbo de tempo.
- Sem a senha do backup, ninguém recupera o arquivo.

## Para o advogado conferir
- [ ] Textos de consentimento padrão
- [ ] Contrato e termo de tratamento de dados entre a clínica e a ArtiSys
- [ ] Prazo de guarda por profissão e descarte ao fim do prazo
- [ ] Atendimento a pedido de acesso, correção e portabilidade
- [ ] Aviso de privacidade da página de pedido de horário
- [ ] O que fazer e quem avisar em caso de vazamento
