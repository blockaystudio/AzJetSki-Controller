import {bindCustomerSearch} from './customer-search.js';

export function mountSchedulingCustomer(root, {request, employeeMode = false}) {
  const holder = root.querySelector('#scheduleCustomerForm');
  const booking = root.querySelector('#newAppointment');
  const select = booking.elements.customerId;
  bindCustomerSearch(root.querySelector('#scheduleCustomerSearch'), select, request);

  const fields = [
    ['name','Full name','text'], ['phone','Phone','tel'], ['email','Email','email'],
    ['address_line1','Street address','text'], ['city','City','text'],
    ['state','State','text'], ['postal_code','ZIP / postal code','text']
  ];
  const required = employeeMode ? ['name','phone'] : ['name','address_line1','city','state','postal_code'];
  holder.innerHTML = `<form id="newScheduleCustomer">
    ${fields.map(([name,label,type]) => `<label class="ops-field">${label}${required.includes(name) ? ' (required)' : ' (optional)'}
      <input class="ops-input" name="${name}" type="${type}" ${required.includes(name) ? 'required' : ''} ${name === 'state' && !employeeMode ? 'value="AZ"' : ''}></label>`).join('')}
    <button type="submit" class="ops-button">Create and select customer</button><p role="status" data-result></p><div data-customer-review></div></form>`;
  const form = holder.querySelector('form'), submit = form.querySelector('[type=submit]');
  const status = form.querySelector('[data-result]'), review = form.querySelector('[data-customer-review]');
  let busy = false, lastAttempt = null, unknown = null, conflict = null, reviewVersion = 0;
  const values = () => Object.fromEntries(fields.map(([name]) => [name,form.elements[name].value.trim()]));
  const sameValues = (a,b) => fields.every(([name]) => a[name] === b[name]);
  function attemptFor(input, separate = false) {
    if (!lastAttempt || !sameValues(lastAttempt.values,input) || lastAttempt.separate !== separate) {
      const body = {...input};
      if (employeeMode) body.requestKey = crypto.randomUUID();
      if (separate) body.allowDuplicate = true;
      lastAttempt = {values:input, separate, body};
    }
    return lastAttempt;
  }
  function clearChoices() {
    reviewVersion++;
    review.replaceChildren();
  }
  function action(label, handler, customerId) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ops-button ops-secondary';
    button.textContent = label;
    if (customerId) button.dataset.selectCustomer = String(customerId);
    button.onclick = handler;
    review.append(button);
  }
  function selectCustomer(customer, attempted, saved) {
    const id = String(customer.id);
    let option = Array.from(select.options).find(item => item.value === id);
    if (!option) { option = new Option('',id); select.add(option); }
    option.textContent = [customer.name,customer.phone].filter(Boolean).join(' · ');
    select.value = id;
    root.querySelector('#scheduleCustomerSearch').value = '';
    if (sameValues(values(),attempted.values)) form.reset();
    clearChoices();
    unknown = conflict = null;
    lastAttempt = null;
    submit.formNoValidate = false;
    submit.disabled = false;
    submit.textContent = 'Create and select customer';
    status.textContent = saved ? 'Customer saved and selected above. Enter the appointment details.' : 'Existing customer selected for this appointment.';
    booking.elements.title.focus();
  }
  async function findMatches(attempt, reason, supplied) {
    clearChoices();
    const version = reviewVersion;
    try {
      let rows = supplied;
      if (!Array.isArray(rows)) {
        if (employeeMode) {
          const query = new URLSearchParams({phone:attempt.values.phone,email:attempt.values.email});
          rows = (await request('/api/employee/customer-matches?' + query)).candidates;
        } else {
          rows = (await request('/api/pos/customers?q=' + encodeURIComponent(attempt.values.name))).customers;
        }
      }
      if (version !== reviewVersion || !holder.isConnected) return;
      if (!Array.isArray(rows)) throw Error('Customer search did not return a list.');
      for (const customer of rows) action('Use ' + [customer.name,customer.phone,customer.email].filter(Boolean).join(' · '), () => selectCustomer(customer, attempt, false), customer.id);
      if (reason === 'duplicate' && rows.length && employeeMode) {
        action('Create a separate customer with these details', () => {
          if (form.reportValidity() && sameValues(values(),attempt.values)) send(attemptFor(values(),true));
        });
      }
      if (!rows.length) status.textContent = reason === 'duplicate'
        ? 'No saved match was returned. Check the phone and email before trying again.'
        : 'No matching customer was found. Review the entered details and directory before starting another save.';
      if (reason === 'conflict' || (reason === 'unknown' && !employeeMode)) {
        action('I checked the directory. Start a new submission', () => {
          unknown = conflict = lastAttempt = null;
          submit.formNoValidate = false;
          clearChoices();
          submit.disabled = false;
          status.textContent = 'Review the entered details and submit when ready.';
        });
      }
    } catch (error) {
      if (version !== reviewVersion || !holder.isConnected) return;
      status.textContent = 'Customer search is unavailable. ' + error.message;
      action('Retry customer search', () => findMatches(attempt, reason));
    }
  }
  async function send(attempt) {
    if (busy) return;
    busy = true;
    clearChoices();
    status.textContent = 'Saving customer…';
    const controls = [...form.elements,...booking.elements].map(field => [field,field.disabled]);
    controls.forEach(([field]) => { field.disabled = true; });
    let customer, failure;
    try {
      const data = await request('/api/pos/customers', 'POST', attempt.body);
      if (!Number.isSafeInteger(data?.customer?.id) || data.customer.id < 1) throw Error('A saved customer reference was not received.');
      customer = data.customer;
    } catch (error) { failure = error; }
    finally {
      busy = false;
      controls.forEach(([field,disabled]) => { field.disabled = disabled; });
    }
    if (!holder.isConnected) return;
    if (customer) { selectCustomer(customer, attempt, true); return; }
    const code = Number(failure.status);
    if (!code || code >= 500 || code === 408) {
      unknown = attempt;
      if (employeeMode) {
        submit.disabled = false;
        submit.formNoValidate = true;
        submit.textContent = 'Retry original save';
        status.textContent = 'The save was not confirmed. Retry to recover the original customer or check for a saved match.';
        action('Find saved matches', () => findMatches(attempt,'unknown'));
      } else {
        submit.disabled = true;
        status.textContent = 'The save was not confirmed. Check for a saved customer before creating again.';
        await findMatches(attempt,'unknown');
      }
      return;
    }
    submit.disabled = false;
    submit.formNoValidate = false;
    submit.textContent = 'Create and select customer';
    unknown = conflict = null;
    const duplicate = code === 409 && (Array.isArray(failure.data?.duplicates) || /^possible duplicate customer/i.test(failure.message));
    if (duplicate) {
      status.textContent = 'A customer already shares this phone or email. Review the matching records.';
      await findMatches(attempt,'duplicate',failure.data?.duplicates);
    } else if (code === 409) {
      conflict = attempt;
      submit.disabled = true;
      status.textContent = failure.message + ' Review saved customers before starting another submission.';
      action('Find saved matches', () => findMatches(attempt,'conflict'));
    } else {
      status.textContent = failure.message;
    }
  }
  form.oninput = () => {
    if (!unknown && !conflict) clearChoices();
    form.elements.phone.setCustomValidity('');
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (busy || conflict) return;
    if (unknown) {
      if (employeeMode) send(unknown);
      return;
    }
    const input = values();
    if (employeeMode) {
      const digits = input.phone.replace(/\D/g,'');
      const valid = digits.length === 10 || (digits.length === 11 && digits.startsWith('1')) ||
        (input.phone.startsWith('+') && digits.length >= 7 && digits.length <= 15);
      if (!valid) {
        const message = 'Enter a 10-digit U.S. phone number or include the international country code with +.';
        form.elements.phone.setCustomValidity(message);
        status.textContent = message;
        form.elements.phone.reportValidity();
        return;
      }
    }
    send(attemptFor(input));
  };
}
