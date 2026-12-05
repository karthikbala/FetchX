// Password sign-in for directory review accounts (/login/review). Accounts
// are made by an operator; nobody signs up here. After signing in, the page
// goes back to the Connect request that sent the reviewer to sign in (same
// tab), or to the workspace.
import { clearConnectReturn, readConnectReturn } from './connect-return';

const root = document.querySelector<HTMLElement>('[data-review-signin]');
const form = root?.querySelector<HTMLFormElement>('[data-review-form]');
if (root && form) {
  const error = root.querySelector<HTMLElement>('[data-review-error]')!;
  const status = root.querySelector<HTMLElement>('[data-review-status]')!;
  const submit = root.querySelector<HTMLButtonElement>('[data-review-submit]')!;
  const show = (text: string) => { error.textContent = text; error.hidden = !text; };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const values = new FormData(form);
    const email = String(values.get('email') || '').trim(), password = String(values.get('password') || '');
    if (!email || !password) { show('Enter the email address and password of your review account.'); return; }
    show(''); submit.disabled = true; status.textContent = 'Signing in…';
    try {
      const response = await fetch('/api/control/auth/password', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(15_000),
      });
      let body: { error?: { message?: unknown }; user?: { email?: unknown } } = {};
      try { body = await response.json(); } catch { /* handled below */ }
      if (!response.ok || typeof body.user?.email !== 'string') {
        status.textContent = '';
        show(typeof body.error?.message === 'string' ? body.error.message : 'Sign-in is unavailable right now. Try again in a minute.');
        return;
      }
      (form.elements.namedItem('password') as HTMLInputElement).value = '';
      const back = readConnectReturn();
      status.textContent = 'Signed in as ' + body.user.email + '.';
      if (back) { clearConnectReturn(); window.location.replace(back.href); }
      else window.location.assign('/app');
    } catch {
      status.textContent = ''; show('Sign-in is unavailable right now. Try again in a minute.');
    } finally { submit.disabled = false; }
  });
}
