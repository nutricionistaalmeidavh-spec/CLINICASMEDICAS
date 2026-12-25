# ArtiSys Clínica

> O instalador agora sai da pasta [`next/`](next/README.md). O que está descrito abaixo é o sistema antigo, mantido só para testar a migração dos dados.

Sistema desktop de gestão para clínicas médicas e odontológicas, construído com **Electron + JavaScript + sql.js**.

A aplicação foi estruturada para concentrar a jornada operacional da clínica em uma única interface:

`Paciente → Agenda → Atendimento → Prontuário/Odontologia → Financeiro → Retorno`

## Estado atual

- Desktop Windows x64
- Electron 44.2.0
- Persistência clínica local com SQLite via `sql.js`
- Banco do desktop salvo em `userData` como `plennus-clinic.db.enc`
- Criptografia do banco com `safeStorage` do Electron/sistema operacional
- Migrações versionadas e incrementais
- Backup e restauração validados
- Atualização automática via GitHub Releases
- CI, testes e build Windows automatizados no GitHub Actions

> O núcleo clínico funciona localmente. Recursos que dependem de serviços externos, como atualização do aplicativo, abertura do WhatsApp, certificado digital e emissão fiscal, exigem conexão com a internet.

## Módulos

### Dashboard executivo

- indicadores operacionais e gerenciais
- receita recebida no mês
- ticket médio
- recebíveis vencidos
- pacientes e consultas
- sala de espera
- retornos pendentes
- tratamentos odontológicos ativos
- orçamentos odontológicos pendentes
- estoque crítico
- repasses pendentes
- pendências clínicas e exames
- visibilidade dos indicadores conforme o perfil do usuário

### Agenda

- agenda multiprofissional
- grade de horários
- bloqueio de conflitos
- status do atendimento
- fila/sala de espera
- vínculo com paciente, profissional, procedimento e convênio
- integração com CRM, financeiro, estoque e odontologia
- geração de mensagens operacionais para WhatsApp

### Pacientes e prontuário

- cadastro de pacientes
- validação de CPF
- workspace central do paciente
- prontuário eletrônico
- evolução em SOAP
- sinais vitais e IMC
- CID/diagnóstico
- prescrição
- histórico longitudinal
- arquivos clínicos
- consentimentos
- exames laboratoriais estruturados
- pendências clínicas
- busca global
- importação de pacientes por CSV/XLSX

### Odontologia

- odontograma permanente e decíduo no padrão FDI
- condições por dente e face
- histórico odontológico
- plano de tratamento
- procedimentos por dente/face
- orçamento odontológico
- versionamento de orçamento
- aprovação total ou parcial
- controle de execução do tratamento
- integração com Agenda
- integração com Financeiro
- integração com Estoque
- integração com CRM e WhatsApp
- cobrança baseada no valor efetivamente aprovado

### Financeiro

- contas a pagar e receber
- categorias financeiras
- competência e vencimento
- formas de pagamento
- baixas e cancelamentos
- identificação de títulos vencidos
- caixa
- integração de recebimentos com caixa
- repasse profissional automático
- histórico por competência
- vínculo com paciente, profissional e procedimento

### Certificado digital e emissão fiscal opcional

- módulo de certificado digital reutilizável, atualmente configurado com a loja parceira UTW/ArtiSys
- emissão/renovação de e-CNPJ A1 e e-CPF A1 ocorre fora do Plennus; dados da certificação não são enviados ao banco clínico
- módulo fiscal reutilizável com provider inicial Focus NFe
- a clínica conecta **a própria conta e o próprio token** do provedor; contratação e cobrança do serviço fiscal não são assumidas pelo Plennus
- suporte inicial aos fluxos comuns de NFS-e municipal e NFS-e Nacional via Focus: emissão, consulta e cancelamento
- perfil fiscal configurável pela clínica conforme orientação da contabilidade; o sistema não escolhe CNAE, item de serviço, código tributário, regime ou alíquota automaticamente
- o token Focus é armazenado em `userData/fiscal-connection.enc`, criptografado com `safeStorage`, fora do renderer e fora do banco SQLite clínico
- o token fiscal não é incluído no backup portátil do banco; ao migrar para outro computador, a conta fiscal deve ser reconectada

> Municípios e provedores de NFS-e podem exigir campos e regras adicionais. A integração cobre o contrato comum do provider, mas a homologação fiscal real deve ser validada com a conta da clínica e seus dados tributários antes de usar produção.

### Estoque clínico

- cadastro de materiais e insumos
- código, unidade e fabricante
- estoque mínimo
- lote e validade
- entrada, saída e ajuste
- prevenção de estoque negativo
- alerta de estoque crítico
- vínculo de consumo por procedimento
- baixa automática após procedimento realizado quando configurada

### CRM de pacientes

- estágios da jornada do paciente
- pacientes novos, agendados, em acompanhamento, retorno e inativos
- histórico de interações
- próxima ação e próximo contato
- oportunidades de tratamento/orçamento
- acompanhamento de retornos
- integração com agenda e WhatsApp

### WhatsApp operacional

- fila de confirmação de consulta
- lembrete de consulta
- retorno/follow-up
- acompanhamento de orçamento
- cobrança
- deduplicação de mensagens por origem/data
- abertura do WhatsApp para revisão e envio pelo usuário

> O Plennus Clinic não confirma entrega automática de mensagens sem um provedor externo de WhatsApp configurado. A fila é gerada automaticamente, mas o envio permanece assistido pelo usuário.

### Documentos

- modelos de documentos
- documentos vinculados ao paciente/profissional
- receituários e atestados
- geração de PDF A4
- impressão
- anexos e imagens clínicas permitidas

### Administração e segurança

- usuários e perfis de acesso
- matriz centralizada de permissões
- bloqueio de navegação direta para módulos não autorizados
- auditoria de alterações relevantes
- proteção contra desativação do último administrador
- Electron com `contextIsolation`, `sandbox` e `webSecurity`
- Node.js desabilitado no renderer
- bloqueio de popups e navegação arbitrária
- permissões do Chromium negadas por padrão
- credenciais fiscais isoladas no processo principal do Electron

## Acesso inicial

A instalação não vem com usuário nem senha. No primeiro acesso, a clínica cria a conta de administrador, com senha de pelo menos 10 caracteres.

Contas antigas que ainda usam a senha `123` precisam trocá-la ao entrar.

## Prontuário

O registro começa como rascunho. Depois de finalizado, não pode ser alterado nem apagado: a trava fica no banco. A correção é feita por adendo, com motivo, autor e data.

## Persistência e backup

No desktop Electron, o banco não depende de `localStorage` para persistência principal.

O banco SQLite serializado pelo `sql.js` é criptografado pelo Electron usando `safeStorage` e salvo no diretório `userData` do sistema operacional.

### Backup portátil

O sistema suporta backup `.plennusbkp` com:

- AES-256-GCM
- derivação de chave por PBKDF2
- senha definida pelo usuário
- validação estrutural do SQLite
- `PRAGMA integrity_check`
- detecção de arquivo adulterado/senha incorreta
- snapshot automático antes de restauração
- snapshots de segurança antes de migrações
- compatibilidade de importação com backup legado `.db`

## Atualização automática

O desktop usa `electron-updater` com GitHub Releases.

Fluxo:

`pedido manual com "publicar" → testes → build Windows → GitHub Release → electron-updater`

O workflow gera e valida:

- `ArtiSys-Clinica-Setup-<versão>.exe`
- `ArtiSys-Clinica-Setup-<versão>.exe.blockmap`
- `latest.yml`

No aplicativo:

- a verificação ocorre automaticamente após a inicialização do Windows empacotado
- a nova versão é apresentada ao usuário
- o download é iniciado por ação do usuário
- o progresso é exibido
- a instalação ocorre após confirmação para reiniciar
- pré-releases são ignoradas

## Desenvolvimento

Requisitos recomendados:

- Node.js 22
- npm
- Windows para validar o instalador NSIS

Instalação:

```bash
npm install
```

Executar em desenvolvimento:

```bash
npm start
```

Validar sintaxe:

```bash
npm run lint
```

Executar testes:

```bash
npm test
```

Gerar instalador Windows x64 localmente:

```bash
npm run build
```

O instalador é gerado em `dist/`.

## Base nova

A próxima versão (React, servidor local e SQLite) está em [`next/`](next/README.md) e ainda não entra no instalador. O andamento está em [docs/ROADMAP.md](docs/ROADMAP.md).

## Arquitetura resumida

```text
Electron main process
├── segurança de janela
├── persistência criptografada
├── backup/restore
├── arquivos/documentos
├── credencial e cliente do provider fiscal
└── updater

Preload
└── APIs IPC restritas

Renderer
├── core
│   ├── autenticação e permissões
│   ├── migrações
│   ├── auditoria
│   ├── modelos clínicos/operacionais
│   └── navegação/shell
│
├── modules
│   ├── certificate-digital
│   └── fiscal
│
└── domains
    ├── dashboard
    ├── pacientes
    ├── profissionais
    ├── agenda
    ├── prontuário
    ├── documentos
    ├── financeiro
    ├── estoque
    ├── CRM
    ├── WhatsApp
    ├── odontologia
    └── commercial-services (adaptador Plennus)
```

## Observações de produto

- NFS-e é um recurso opcional e depende de uma conta fiscal externa configurada pela clínica.
- A compra de certificado A1 pela loja parceira não conecta automaticamente esse certificado ao provedor fiscal; a configuração exigida pelo provider continua sendo responsabilidade da conta da clínica.
- NF-e/NFC-e para venda de produtos não faz parte desta entrega inicial.
- Assinatura eletrônica externa de documentos clínicos não faz parte do escopo atual.
- O desktop mantém arquitetura local-first e não depende de Cloudflare para atualizações.
- Atualizações do desktop são distribuídas por GitHub Releases.

## Publicar uma versão

Entrar na `main` não publica nada. Para publicar o instalador e a atualização automática dos clientes: Actions, **Instalador ArtiSys Clínica**, Run workflow na `main`, com **publicar** marcado. Sem marcar, o workflow só gera o instalador para teste.
