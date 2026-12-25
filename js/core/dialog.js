/**
 * Diálogo de entrada próprio. O Electron não implementa window.prompt():
 * toda chamada a prompt() voltava vazia e o fluxo era cancelado sem aviso.
 */
(function (root) {
  function ask({ title, message = '', fields, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', validate = null } = {}) {
    const list = Array.isArray(fields) && fields.length ? fields : [{ name: 'value', label: '', type: 'text' }];
    return new Promise(resolve => {
      const previous = document.activeElement;
      const overlay = document.createElement('div');
      overlay.className = 'plennus-dialog-overlay';
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(16,24,32,.45);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px;';
      const form = document.createElement('form');
      form.className = 'card plennus-dialog';
      form.setAttribute('role', 'dialog');
      form.setAttribute('aria-modal', 'true');
      form.style.cssText = 'width:100%;max-width:440px;margin:0;background:#fff;';
      const heading = document.createElement('div');
      heading.className = 'card-title';
      heading.id = 'plennus-dialog-title';
      heading.textContent = title || '';
      form.setAttribute('aria-labelledby', heading.id);
      form.append(heading);
      if (message) {
        const text = document.createElement('p');
        text.className = 'text-muted mb-10';
        text.style.whiteSpace = 'pre-line';
        text.textContent = message;
        form.append(text);
      }
      const inputs = list.map((field, index) => {
        const group = document.createElement('div');
        group.className = 'form-group';
        const label = document.createElement('label');
        const id = `plennus-dialog-${field.name || index}`;
        label.htmlFor = id;
        label.textContent = field.label || '';
        let input;
        if (Array.isArray(field.options)) {
          input = document.createElement('select');
          field.options.forEach(option => {
            const item = document.createElement('option');
            item.value = option.value;
            item.textContent = option.label;
            input.append(item);
          });
        } else {
          input = document.createElement(field.type === 'textarea' ? 'textarea' : 'input');
          if (field.type !== 'textarea') input.type = field.type || 'text';
        }
        input.id = id;
        input.value = field.value ?? (Array.isArray(field.options) ? field.options[0]?.value ?? '' : '');
        if (field.autocomplete) input.autocomplete = field.autocomplete;
        group.append(label, input);
        form.append(group);
        return { name: field.name || String(index), input };
      });
      const error = document.createElement('p');
      error.className = 'plennus-dialog-error';
      error.setAttribute('role', 'alert');
      error.style.cssText = 'color:#B00020;margin:0 0 10px;min-height:18px;';
      const actions = document.createElement('div');
      actions.className = 'form-actions';
      const ok = document.createElement('button');
      ok.type = 'submit';
      ok.className = 'btn btn-primary btn-sm';
      ok.textContent = confirmLabel;
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn btn-secondary btn-sm';
      cancel.textContent = cancelLabel;
      actions.append(ok, cancel);
      form.append(error, actions);
      overlay.append(form);

      function close(result) {
        document.removeEventListener('keydown', onKey, true);
        overlay.remove();
        previous?.focus?.();
        resolve(result);
      }
      function onKey(event) {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(null); }
      }
      form.addEventListener('submit', event => {
        event.preventDefault();
        const values = Object.fromEntries(inputs.map(item => [item.name, item.input.value]));
        const problem = typeof validate === 'function' ? validate(values) : null;
        if (problem) { error.textContent = problem; return; }
        close(values);
      });
      cancel.addEventListener('click', () => close(null));
      document.addEventListener('keydown', onKey, true);
      document.body.append(overlay);
      inputs[0].input.focus();
    });
  }

  /** Substituto direto de prompt(): devolve o texto, ou null se a pessoa cancelar. */
  async function askText(message, value = '', { type = 'text', title = 'Plennus Clinic', validate = null } = {}) {
    const answer = await ask({ title, message, fields: [{ name: 'value', type, value }], validate: validate ? values => validate(values.value) : null });
    return answer ? answer.value : null;
  }

  root.PlennusDialog = { ask, askText };
})(typeof window !== 'undefined' ? window : globalThis);
