globalThis.__lwlBulkProgress = class {
  constructor(username, stop, phase = 'scan') {
    this.username = username;
    this.stop = stop;
    this.saved = 0;
    this.skipped = 0;
    this.element = document.createElement('div');
    this.element.className = 'lwl-download-banner';
    const status = document.createElement('div');
    status.className = 'lwl-download-status';
    status.setAttribute('role', 'status');
    this.label = document.createElement('div');
    this.label.className = 'lwl-bulk-label';
    this.detail = document.createElement('div');
    this.detail.className = 'lwl-download-detail';
    status.append(this.label, this.detail);
    this.bar = document.createElement('div');
    this.bar.className = 'lwl-bulk-bar';
    this.fill = document.createElement('div');
    this.bar.append(this.fill);
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.addEventListener('click', () => {
      if (this.finished) {
        this.remove();
      } else if (this.stop) {
        this.button.disabled = true;
        this.label.textContent = 'Stopping download…';
        this.stop();
      }
    });
    this.element.append(status, this.bar, this.button);
    let stack = document.getElementById('lwl-download-banners');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'lwl-download-banners';
      document.body.append(stack);
    }
    stack.append(this.element);
    this.update({phase, posts: 0, files: 0});
  }

  update(state) {
    if (this.finished || this.button.disabled) return;
    this.button.hidden = !this.stop;
    this.button.textContent = 'Stop';
    if (state.phase !== 'download') {
      this.label.textContent = state.phase === 'lookup' ? 'Finding post…' : 'Finding posts…';
      this.detail.textContent = state.phase === 'lookup' ? 'Looking up media' : `${state.posts} posts · ${state.files} files found`;
      this.bar.classList.add('indeterminate');
      return;
    }
    this.saved = state.saved ?? state.completed;
    this.skipped = state.skipped || 0;
    const percent = state.total ? Math.floor(state.completed / state.total * 100) : 0;
    this.label.textContent = 'Downloading…';
    this.detail.textContent = `${state.completed}/${state.total} files · ${percent}%`;
    this.bar.classList.remove('indeterminate');
    this.bar.setAttribute('role', 'progressbar');
    this.bar.setAttribute('aria-label', 'Download progress');
    this.bar.setAttribute('aria-valuenow', String(percent));
    this.fill.style.width = percent + '%';
  }

  finish(state, error) {
    if (this.finished) return;
    this.finished = true;
    this.bar.classList.remove('indeterminate');
    this.label.textContent = state === 'complete' ? 'Download complete' : 'Download stopped';
    const saved = `${this.saved} ${this.saved === 1 ? 'file' : 'files'} saved`;
    this.detail.textContent = error || `${saved}${this.skipped ? ' · ' + this.skipped + ' already on disk' : ''}`;
    if (error && this.saved) this.label.textContent += ` · ${saved}`;
    this.detail.title = this.detail.textContent;
    this.detail.tabIndex = error ? 0 : -1;
    this.button.hidden = false;
    this.button.disabled = false;
    this.button.textContent = 'Close';
    if (state === 'complete') {
      this.fadeTimer = setTimeout(() => {
        this.element.classList.add('lwl-download-fade');
        this.removeTimer = setTimeout(() => this.remove(), 180);
      }, 1100);
    }
  }

  remove() {
    clearTimeout(this.fadeTimer);
    clearTimeout(this.removeTimer);
    const stack = this.element.parentElement;
    this.element.remove();
    if (stack && !stack.childElementCount) stack.remove();
  }
};
