(function (root) {
  function passwordProblem({ nova, confirmacao }) {
    if (String(nova || '').length < 10) return 'A senha precisa ter pelo menos 10 caracteres.';
    if (nova !== confirmacao) return 'As senhas não são iguais.';
    return null;
  }

  /** Primeiro acesso: sem usuário cadastrado, a clínica cria o próprio administrador. */
  async function refreshFirstAccess() {
    const body = document.querySelector('#login-screen .login-body');
    if (!body || !root.DB?.isReady?.()) return false;
    let network = null;
    try { network = await root.PlennusClinicNetwork?.status?.(); } catch (_) { /* modo local */ }
    const needed = network?.mode !== 'client' && Number(root.DB.query('SELECT COUNT(*) c FROM usuarios')[0]?.c || 0) === 0;
    let form = document.getElementById('first-access');
    body.querySelectorAll('[data-login-field]').forEach(el => { el.style.display = needed ? 'none' : ''; });
    if (!needed) { form?.remove(); return false; }
    if (form) return true;
    form = document.createElement('form');
    form.id = 'first-access';
    form.innerHTML = `
      <p class="text-muted mb-10"><strong>Primeiro acesso.</strong> Crie a conta de quem administra a clínica.</p>
      <div class="form-group"><label for="fa-clinica">Nome da clínica</label><input id="fa-clinica" type="text" maxlength="120" required></div>
      <div class="form-group"><label for="fa-nome">Seu nome</label><input id="fa-nome" type="text" maxlength="120" required></div>
      <div class="form-group"><label for="fa-usuario">Usuário para entrar</label><input id="fa-usuario" type="text" maxlength="40" autocomplete="username" required></div>
      <div class="form-group"><label for="fa-senha">Senha (mínimo 10 caracteres)</label><input id="fa-senha" type="password" autocomplete="new-password" required></div>
      <div class="form-group"><label for="fa-confirma">Repita a senha</label><input id="fa-confirma" type="password" autocomplete="new-password" required></div>
      <p id="fa-erro" role="alert" style="color:#B00020;min-height:18px;margin:0 0 8px;"></p>
      <button class="btn btn-primary" type="submit" id="fa-criar">Criar conta e continuar</button>`;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const value = id => document.getElementById(id).value;
      const error = document.getElementById('fa-erro');
      const user = value('fa-usuario').trim();
      const problem = !/^[a-zA-Z0-9._-]{3,40}$/.test(user)
        ? 'O usuário precisa ter de 3 a 40 letras ou números, sem espaço.'
        : passwordProblem({ nova: value('fa-senha'), confirmacao: value('fa-confirma') });
      if (problem) { error.textContent = problem; return; }
      if (Number(root.DB.query('SELECT COUNT(*) c FROM usuarios')[0]?.c || 0) > 0) return refreshFirstAccess();
      const password = value('fa-senha');
      root.DB.run("INSERT INTO usuarios (nome,usuario,senha,nivel,ativo) VALUES (?,?,?,'admin',1)", [value('fa-nome').trim(), user, await root.hashPassword(password)]);
      root.DB.run("INSERT OR REPLACE INTO configuracoes (chave,valor) VALUES ('nome_clinica',?)", [value('fa-clinica').trim()]);
      await root.DB.save();
      await refreshFirstAccess();
      document.getElementById('login-user').value = user;
      document.getElementById('login-pass').value = password;
      await fazerLogin();
    });
    body.prepend(form);
    document.getElementById('fa-clinica').focus();
    return true;
  }

  async function requireDefaultPasswordReplacement(userRow, suppliedPassword, { remote = false } = {}) {
    if (suppliedPassword !== '123') return true;
    if (remote) {
      alert('Esta conta ainda usa a senha inicial. Altere a senha no computador Hub antes de continuar usando o acesso pela rede.');
      return false;
    }
    const answer = await root.PlennusDialog.ask({
      title: 'Crie uma nova senha',
      message: 'Esta conta ainda usa a senha inicial. Escolha uma senha com pelo menos 10 caracteres.',
      fields: [
        { name: 'nova', label: 'Nova senha', type: 'password', autocomplete: 'new-password' },
        { name: 'confirmacao', label: 'Repita a nova senha', type: 'password', autocomplete: 'new-password' }
      ],
      confirmLabel: 'Salvar senha',
      validate: passwordProblem
    });
    if (!answer) return false;
    const nova = answer.nova;
    const newHash = await root.hashPassword(nova);
    root.DB.run('UPDATE usuarios SET senha=? WHERE id=?', [newHash, userRow.id]);
    userRow.senha = newHash;
    alert('Senha inicial substituída com sucesso. Continue usando a nova senha nos próximos acessos.');
    return true;
  }

  async function authenticateInRenderer(user, pass) {
    const rows = root.DB.query('SELECT * FROM usuarios WHERE usuario=? AND ativo=1', [user]);
    if (rows.length && rows[0].senha === pass) {
      root.DB.run('UPDATE usuarios SET senha=? WHERE id=?', [await root.hashPassword(pass), rows[0].id]);
      rows[0].senha = await root.hashPassword(pass);
    }
    const passwordHash = await root.hashPassword(pass);
    if (rows.length && rows[0].senha !== passwordHash) rows.length = 0;
    if (!rows.length) return { ok: false, error: 'Usuário ou senha inválidos.' };
    return { ok: true, user: rows[0], session: null, remote: false };
  }

  async function authenticateLocally(user, pass) {
    const isolationApi = root.electronAPI?.dataIsolation;
    if (!isolationApi?.authenticate) return authenticateInRenderer(user, pass);
    const result = await isolationApi.authenticate({ username: user, password: pass });
    if (!result?.ok) return result || { ok: false, error: 'Usuário ou senha inválidos.' };
    try {
      if (root.DB?.activateSession && result.session) await root.DB.activateSession(result.session);
      const row = root.DB.query('SELECT * FROM usuarios WHERE id=?', [result.user.id])[0];
      return { ok: true, user: row || result.user, session: result.session, remote: false };
    } catch (error) {
      if (result.session?.token) await isolationApi.endSession?.(result.session.token).catch(() => {});
      return { ok: false, error: error.message };
    }
  }

  async function authenticateRemoteProfessional(user, pass) {
    if (!root.PlennusClinicNetwork?.authenticateRemoteProfessional) {
      return { ok: false, error: 'Cliente Clinic Network ainda não está disponível.' };
    }
    try {
      const result = await root.PlennusClinicNetwork.authenticateRemoteProfessional(user, pass);
      return { ...result, remote: true };
    } catch (error) {
      return { ok: false, error: error.message, remote: true };
    }
  }

  async function resolveAuthentication(user, pass) {
    let network = null;
    try { network = await root.PlennusClinicNetwork?.status?.(); }
    catch (_) { /* segue em modo local */ }
    if (network?.mode === 'client') {
      if (!network.paired) return { ok: false, error: 'Este computador está configurado como cliente, mas ainda não foi pareado com o Clinic Hub.', remote: true };
      return authenticateRemoteProfessional(user, pass);
    }
    return authenticateLocally(user, pass);
  }

  async function fazerLogin() {
    if (!root.DB || !root.DB.isReady()) return alert('Banco de dados ainda não está pronto. Aguarde ou recarregue (Ctrl+R).');
    const user = document.getElementById('login-user').value.trim();
    const pass = document.getElementById('login-pass').value.trim();
    if (!user || !pass) return alert('Preencha usuário e senha.');

    const authentication = await resolveAuthentication(user, pass);
    if (!authentication?.ok) return alert(authentication?.error || 'Usuário ou senha inválidos.');
    if (!(await requireDefaultPasswordReplacement(authentication.user, pass, { remote: authentication.remote }))) {
      if (root.DB?.deactivateSession) await root.DB.deactivateSession();
      if (authentication.remote) await root.PlennusClinicNetwork?.disconnect?.().catch(() => {});
      return;
    }

    currentUser = authentication.user;
    const nivel = currentUser.nivel || 'admin';
    const role = root.PlennusAccessControl.getRoleMeta(nivel);

    document.getElementById('user-display').textContent = `Olá, ${currentUser.nome}`;
    const badgeEl = document.getElementById('user-role-badge');
    if (badgeEl) badgeEl.innerHTML = `<span class="badge-role ${role.className}">${role.label}</span>`;

    aplicarPermissoesMenu(nivel);
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-screen').style.display = 'block';
    root.PlennusClinicNetworkStatus?.refresh?.();
    root.PlennusClinicNetworkWorkflow?.applyRemoteUiGuards?.();
    navegar(root.PlennusAccessControl.getLandingPage(nivel));
  }

  function aplicarPermissoesMenu(nivel) {
    document.querySelectorAll('.menu-item').forEach(item => {
      const roleAllowed = root.PlennusAccessControl.canViewMenuItem(nivel, item.dataset.roles);
      const pageAllowed = !item.dataset.page || root.PlennusAccessControl.canNavigateToPage(nivel, item.dataset.page);
      item.style.display = roleAllowed && pageAllowed ? 'flex' : 'none';
    });

    const userManageCard = document.getElementById('card-usuarios-gestao');
    if (userManageCard) userManageCard.style.display = nivel === 'admin' ? 'block' : 'none';

    const canOpenCrm = root.PlennusAccessControl.canNavigateToPage(nivel, 'crm');
    document.querySelectorAll('.dashboard-kpi-action').forEach(item => {
      const action = item.getAttribute('onclick') || '';
      if (action.includes("navegar('crm')")) item.style.display = canOpenCrm ? '' : 'none';
    });
    const returnsPanel = document.getElementById('dashboard-retornos')?.closest('.dashboard-panel');
    if (returnsPanel) returnsPanel.style.display = canOpenCrm ? '' : 'none';
  }

  async function fazerLogout() {
    if (!confirm('Deseja realmente sair?')) return;
    try {
      if (root.PlennusClinicNetwork?.isClientMode?.()) await root.PlennusClinicNetwork.disconnect().catch(() => {});
      if (root.DB?.deactivateSession) await root.DB.deactivateSession();
    } finally {
      currentUser = null;
      document.getElementById('login-pass').value = '';
      document.getElementById('app-screen').style.display = 'none';
      document.getElementById('login-screen').style.display = 'flex';
      root.PlennusClinicNetworkStatus?.refresh?.();
      root.PlennusClinicNetworkWorkflow?.applyRemoteUiGuards?.();
    }
  }

  root.PlennusFirstAccess = { refresh: refreshFirstAccess };
  root.authenticateRemoteProfessional = authenticateRemoteProfessional;
  root.fazerLogin = fazerLogin;
  root.aplicarPermissoesMenu = aplicarPermissoesMenu;
  root.fazerLogout = fazerLogout;
})(typeof window !== 'undefined' ? window : globalThis);