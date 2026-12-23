(() => {
  const form = document.getElementById('diagnostic-form');
  const fields = form.querySelector('fieldset');
  const submit = form.querySelector('button');
  const status = document.getElementById('form-status');
  const nameField = document.getElementById('name');
  const contactField = document.getElementById('contact');
  const consent = document.getElementById('consent');
  const crmEndpoint = form.action;
  const backupEndpoint =
    'https://script.google.com/macros/s/AKfycbzwe7m82M30meKpxDOOy7XsPfPnPpYPuzE91GJ63Obd70AwrzlcepzUlHhAkvb1-TeI/exec';
  const goal = 'Бесплатная диагностика';
  const buttonLabel = submit.textContent;
  let sending = false;
  let lastAttempt;

  const analyticsNotice = document.getElementById('analytics-notice');
  const analyticsConsentKey = 'ef_cookie_consent_v2';
  const vkPixelId = '3789701';
  let vkPixelStarted = false;

  function startVkPixel() {
    if (vkPixelStarted) return;
    const queue = window._tmr || (window._tmr = []);
    queue.push({ id: vkPixelId, type: 'pageView', start: Date.now() });
    const script = document.createElement('script');
    script.id = 'tmr-code';
    script.async = true;
    script.src = 'https://top-fwz1.mail.ru/js/code.js';
    document.head.appendChild(script);
    vkPixelStarted = true;
  }

  if (analyticsNotice) {
    let choice;
    try {
      choice = localStorage.getItem(analyticsConsentKey);
    } catch {
      // The visitor can still choose for the current page.
    }
    if (choice === 'accepted') {
      startVkPixel();
    } else if (choice !== 'declined') {
      analyticsNotice.hidden = false;
      analyticsNotice.querySelectorAll('[data-analytics-choice]').forEach(button => {
        button.addEventListener('click', () => {
          const value = button.dataset.analyticsChoice;
          try {
            localStorage.setItem(analyticsConsentKey, value);
          } catch {
            // Continue without a stored preference.
          }
          analyticsNotice.hidden = true;
          if (value === 'accepted') startVkPixel();
        });
      });
    }
  }

  function trackDiagnosticApplication() {
    if (!vkPixelStarted) return;
    try {
      window._tmr.push({ id: vkPixelId, type: 'reachGoal', goal: 'diagnostic_application' });
    } catch (error) {
      console.warn('Не удалось передать событие заявки в VK Рекламу.', error);
    }
  }

  function contactDetails(value) {
    if (/^(?:@|(?:https?:\/\/)?(?:t\.me|telegram\.me)\/)[a-z0-9_]{4,}\/?$/i.test(value)
        || /^[a-z][a-z0-9_]{3,31}$/i.test(value)) {
      return { phone: '', method: 'telegram', comment: 'Telegram: ' + value };
    }
    if (/^(?:https?:\/\/)?(?:(?:www|m)\.)?vk\.(?:com|ru)\/[a-z0-9_.-]+\/?(?:[?#][^\s]*)?$/i.test(value)) {
      return { phone: '', method: 'vk', comment: 'ВКонтакте: ' + value };
    }
    const digits = value.replace(/\D/g, '');
    if (/^\+?[\d()\s.-]+$/.test(value) && digits.length >= 7 && digits.length <= 15) {
      return { phone: value, method: 'call', comment: '' };
    }
    return { phone: '', method: 'other', comment: 'Контакт: ' + value };
  }

  function renderStatus(state, message) {
    status.dataset.state = state;
    status.textContent = message;
  }

  async function saveLead(payload) {
    const { original_payload: original, ...application } = payload;
    const body = new URLSearchParams({
      ...application,
      consent_given: application.consent_given ? '1' : '0'
    });
    for (const [key, value] of Object.entries(original)) {
      body.set(`original_payload[${key}]`, value);
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch(crmEndpoint, {
          method: 'POST',
          body,
          signal: controller.signal
        });
        const result = await response.json().catch(() => null);
        if (response.ok && result?.ok === true) return;
        if (response.status >= 400 && response.status < 500) {
          throw Object.assign(new Error(`CRM returned HTTP ${response.status}`), { permanent: true });
        }
        throw new Error(`CRM did not confirm the application (HTTP ${response.status})`);
      } catch (error) {
        if (error.permanent || attempt === 1) throw error;
      } finally {
        clearTimeout(timeout);
      }
      await new Promise(resolve => setTimeout(resolve, 600));
    }
  }

  function saveBackup(values) {
    const body = new URLSearchParams(values).toString();
    const type = 'application/x-www-form-urlencoded;charset=UTF-8';
    try {
      if (navigator.sendBeacon?.(backupEndpoint, new Blob([body], { type }))) return;
    } catch {
      // Fall back to a normal request if the browser rejects the beacon.
    }
    return fetch(backupEndpoint, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': type },
      body,
      keepalive: true
    });
  }

  for (const field of [nameField, contactField]) {
    field.addEventListener('input', () => field.setCustomValidity(''));
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending) return;

    const name = nameField.value.trim();
    const contact = contactField.value.trim();
    nameField.setCustomValidity(name ? '' : 'Укажите ваше имя.');
    contactField.setCustomValidity(contact ? '' : 'Оставьте контакт, по которому мы сможем с вами связаться.');
    if (!form.reportValidity()) return;

    const website = form.elements.namedItem('website').value;
    if (website) return;
    const details = contactDetails(contact);
    const signature = JSON.stringify([name, contact]);
    if (lastAttempt?.signature !== signature) {
      lastAttempt = {
        signature,
        id: typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
              const digit = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
              return (char === 'x' ? digit : (digit & 3) | 8).toString(16);
            })
      };
    }

    const values = {
      source: window.location.hostname,
      name,
      contact,
      phone: details.phone,
      email: '',
      direction: goal,
      format: goal,
      level: 'Пока не знаю',
      contact_method: details.method,
      comment: details.comment,
      privacy_consent: 'on',
      website
    };
    const utm = {};
    const params = new URLSearchParams(window.location.search);
    for (const field of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      utm[field] = params.get(field) || '';
    }
    const payload = {
      ...values,
      ...utm,
      request_id: lastAttempt.id,
      source: 'group',
      form_name: 'application',
      goal,
      landing_url: window.location.href,
      referrer: document.referrer || '',
      consent_given: consent.checked,
      consent_version: '2026-09-04',
      client_version: 'diagnostic-20261209-2',
      original_payload: { ...values, ...utm }
    };

    sending = true;
    fields.disabled = true;
    submit.textContent = 'Отправляем…';
    form.setAttribute('aria-busy', 'true');
    renderStatus('pending', 'Отправляем заявку…');
    try {
      await saveLead(payload);
      lastAttempt = undefined;
      form.reset();
      renderStatus('success', 'Заявка получена. Напишем вам, чтобы договориться о времени.');
      trackDiagnosticApplication();
      Promise.resolve().then(() => saveBackup({ ...values, ...utm })).catch(error => {
        console.warn('Резервная отправка заявки не удалась.', error);
      });
    } catch (error) {
      console.warn('CRM не подтвердила отправку заявки.', error);
      renderStatus('error', 'Не удалось подтвердить отправку. Попробуйте ещё раз.');
    } finally {
      sending = false;
      fields.disabled = false;
      submit.textContent = buttonLabel;
      form.removeAttribute('aria-busy');
    }
  });

  fields.disabled = false;
})();
