'use strict';

for (const row of document.querySelectorAll('[data-channel]')) {
  const type = row.querySelector('[data-channel-type]');
  const update = () => {
    for (const input of row.querySelectorAll('[data-runtime]')) input.disabled = type.value !== 'shutter';
  };
  type.addEventListener('change', update);
  update();
}

const form = document.getElementById('import-form');
if (form) form.addEventListener('submit', async event => {
  event.preventDefault();
  const file = document.getElementById('import-file').files[0];
  const error = document.getElementById('import-error');
  const button = form.querySelector('button');
  if (!file) return;
  error.textContent = '';
  button.disabled = true;
  try {
    if (file.size > 1024 * 1024) throw new Error('Die Datei darf höchstens 1 MiB groß sein.');
    const response = await fetch('import', {method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/octet-stream', 'X-CSRF-Token': form.elements.csrf.value,
        'X-File-Name': encodeURIComponent(file.name)}, body: await file.arrayBuffer()});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Import fehlgeschlagen.');
    window.location.assign('./?draft=' + encodeURIComponent(result.id));
  } catch (failure) { error.textContent = failure.message; button.disabled = false; }
});
