# Plennus Clinic: base nova (P1 e P2)

Substitui a interface antiga aos poucos. Fica fora do instalador atual até ser homologada em clínica.

| Parte | Onde | O que é |
|---|---|---|
| Regras | `domain/` | Funções puras, sem banco nem tela. `legacy-rules.mjs` reaproveita odontologia, repasse, estoque e fiscal do sistema atual |
| Servidor | `server/` | Node e `node:sqlite`. Único que grava. Confere permissão em cada pedido e audita |
| Tela | `ui/` | React, TypeScript e Mantine |
| Janela | `desktop/` | Electron. Só abre a janela e protege a chave |

## Rodar

```bash
npm ci && npm run build
npm run demo            # http://127.0.0.1:4870, com clínica fictícia
npm test                # regras, servidor, migração e backup
npm run test:e2e        # telas (com Electron instalado na raiz: xvfb-run -a npm run test:e2e)
npx --prefix .. electron desktop/main.cjs   # janela
```

## Segurança

- Registros, adendos, documentos, dados de saúde do cadastro e anexos ficam cifrados (AES-256-GCM). A chave fica fora do banco, protegida pelo Windows.
- **Nome, CPF, contato e agenda não são cifrados no disco.** O sistema antigo cifrava o arquivo inteiro. Use o BitLocker nos computadores da clínica.
- Registro finalizado, adendo, documento emitido e auditoria têm trava no banco.
- Rascunho é só do autor. Compartilhar registros é uma opção da clínica, vale para quem atende o paciente e nunca inclui psicologia.
- Acesso emergencial do administrador pede senha e motivo, dura uma hora e avisa o profissional.
- Outros aparelhos entram por HTTPS e só depois de pareados. O certificado é próprio, então o navegador avisa no primeiro acesso.
- Backup e restauração só no computador principal.

## Migração do sistema antigo

No primeiro acesso, o sistema novo encontra os dados do antigo e oferece trazer. Os originais não são alterados e ganham uma cópia em `next/legacy-original`. O relatório mostra quanto foi achado, quanto veio e o que precisa de atenção. Financeiro, estoque, exames, odontologia e CRM ainda não têm tela aqui: ficam na cópia e entram nos próximos marcos.

## Situação

- Feito e testado no Linux: tudo o que está em P1 e P2 no [roadmap](../docs/ROADMAP.md).
- Falta homologar: Windows real, celulares reais, clínica real. Falta também o instalador da versão nova.
