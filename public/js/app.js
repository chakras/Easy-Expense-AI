/**
 * Client-side JavaScript for the Expense Report App.
 * Handles drag-and-drop upload, file previews, and form interactions.
 */

document.addEventListener('DOMContentLoaded', () => {
  initDropzone();
  initAutoAlerts();
});

// =============================================================================
// Drag & Drop Upload
// =============================================================================
function initDropzone() {
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');
  const filePreview = document.getElementById('filePreview');
  const fileList = document.getElementById('fileList');
  const submitBtn = document.getElementById('submitBtn');
  const uploadSpinner = document.getElementById('uploadSpinner');
  const uploadForm = document.getElementById('uploadForm');

  if (!dropzone || !fileInput) return;

  // Browse Files button — handle explicitly
  const browseBtn = dropzone.querySelector('.btn-outline-primary, [data-browse]');
  if (browseBtn) {
    browseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
  }

  // Click anywhere in dropzone (but not on button/input) to browse
  dropzone.addEventListener('click', (e) => {
    if (!e.target.closest('button') && e.target.tagName !== 'INPUT') {
      fileInput.click();
    }
  });

  // Drag events
  ['dragenter', 'dragover'].forEach((event) => {
    dropzone.addEventListener(event, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
  });

  ['dragleave', 'drop'].forEach((event) => {
    dropzone.addEventListener(event, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    });
  });

  // Handle drop
  dropzone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    if (dt.files.length > 0) {
      fileInput.files = dt.files;
      updateFilePreview();
    }
  });

  // Handle file selection
  fileInput.addEventListener('change', updateFilePreview);

  // Update file preview list
  function updateFilePreview() {
    if (!fileInput.files || fileInput.files.length === 0) {
      filePreview.style.display = 'none';
      submitBtn.disabled = true;
      return;
    }

    filePreview.style.display = 'block';
    submitBtn.disabled = false;
    fileList.innerHTML = '';

    Array.from(fileInput.files).forEach((file) => {
      const icon = getFileIcon(file.type);
      const size = formatFileSize(file.size);

      const item = document.createElement('div');
      item.className = 'file-preview-item';
      item.innerHTML = `
        <span class="file-icon">${icon}</span>
        <div class="file-info">
          <div class="file-name">${escapeHtml(file.name)}</div>
          <div class="file-size">${size}</div>
        </div>
      `;
      fileList.appendChild(item);
    });
  }

  // Show pipeline progress overlay and handle AJAX upload + SSE
  if (uploadForm) {
    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      if (!fileInput.files || fileInput.files.length === 0) return;

      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="bi bi-hourglass-split me-1"></i>Uploading...';
      if (uploadSpinner) uploadSpinner.classList.remove('d-none');

      // Show pipeline progress overlay
      showPipelineOverlay(fileInput.files.length);

      try {
        // Step 1: Upload files via AJAX → get jobId
        const formData = new FormData(uploadForm);
        const uploadResp = await fetch('/upload', {
          method: 'POST',
          body: formData,
        });

        if (!uploadResp.ok) {
          const err = await uploadResp.json();
          throw new Error(err.error || 'Upload failed');
        }

        const { jobId, fileCount } = await uploadResp.json();
        updateOverlayStatus('upload', 'completed', `${fileCount} file(s) uploaded`);

        // Step 2: Open SSE connection for pipeline progress
        const evtSource = new EventSource(`/upload/progress/${jobId}`);

        evtSource.onmessage = (event) => {
          const data = JSON.parse(event.data);

          if (data.step === 'ocr') {
            updateOverlayStatus('ocr', data.status, data.detail, data.duration);
          } else if (data.step === 'classification') {
            updateOverlayStatus('classification', data.status, data.detail, data.duration);
          } else if (data.step === 'costAnalysis') {
            updateOverlayStatus('costAnalysis', data.status, data.detail, data.duration);
          } else if (data.step === 'crm') {
            updateOverlayStatus('crm', data.status, data.detail, data.duration);
          } else if (data.step === 'crmVerify') {
            updateOverlayStatus('crmVerify', data.status, data.detail, data.duration);
          } else if (data.step === 'done') {
            updateOverlayStatus('done', 'completed', data.detail);
          } else if (data.step === 'redirect') {
            evtSource.close();
            updateOverlayStatus('redirect', 'completed', data.message);
            // Redirect after a short delay to show completion
            setTimeout(() => {
              window.location.href = data.redirectUrl;
            }, 1500);
          } else if (data.step === 'error') {
            evtSource.close();
            updateOverlayStatus('error', 'failed', data.detail);
            setTimeout(() => {
              window.location.href = '/upload';
            }, 3000);
          }
        };

        evtSource.onerror = () => {
          evtSource.close();
          updateOverlayStatus('error', 'failed', 'Connection lost. Redirecting...');
          setTimeout(() => {
            window.location.href = '/upload/review';
          }, 2000);
        };
      } catch (err) {
        updateOverlayStatus('error', 'failed', err.message);
        setTimeout(() => {
          window.location.href = '/upload';
        }, 3000);
      }
    });
  }
}

// =============================================================================
// Pipeline Progress Overlay
// =============================================================================
function showPipelineOverlay(fileCount) {
  // Remove any existing overlay
  const existing = document.getElementById('pipelineOverlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'pipelineOverlay';
  overlay.innerHTML = `
    <div class="pipeline-modal">
      <div class="pipeline-header">
        <div class="pipeline-icon-pulse">
          <i class="bi bi-robot"></i>
        </div>
        <h4>AI Agent Pipeline</h4>
        <p class="text-muted mb-0">Processing ${fileCount} file(s) through the multi-agent pipeline</p>
      </div>

      <div class="pipeline-steps">
        <div class="pipeline-step" id="step-upload">
          <div class="step-indicator step-running">
            <div class="spinner-border spinner-border-sm"></div>
          </div>
          <div class="step-content">
            <div class="step-title">Uploading Files</div>
            <div class="step-detail text-muted">Sending ${fileCount} file(s) to server...</div>
          </div>
          <div class="step-duration"></div>
        </div>

        <div class="pipeline-connector"></div>

        <div class="pipeline-step" id="step-ocr">
          <div class="step-indicator step-waiting">
            <i class="bi bi-hourglass"></i>
          </div>
          <div class="step-content">
            <div class="step-title"><i class="bi bi-eye me-1"></i>OCR Agent</div>
            <div class="step-detail text-muted">Extracts text & fields from receipts using Document Intelligence</div>
          </div>
          <div class="step-duration"></div>
        </div>

        <div class="pipeline-connector"></div>

        <div class="pipeline-step" id="step-classification">
          <div class="step-indicator step-waiting">
            <i class="bi bi-hourglass"></i>
          </div>
          <div class="step-content">
            <div class="step-title"><i class="bi bi-tags me-1"></i>Classification Agent</div>
            <div class="step-detail text-muted">Classifies expense type: Hotel, Airfare, or Car Rental</div>
          </div>
          <div class="step-duration"></div>
        </div>

        <div class="pipeline-connector"></div>

        <div class="pipeline-step" id="step-costAnalysis">
          <div class="step-indicator step-waiting">
            <i class="bi bi-hourglass"></i>
          </div>
          <div class="step-content">
            <div class="step-title"><i class="bi bi-calculator me-1"></i>Cost Analysis Agent</div>
            <div class="step-detail text-muted">Uses LLM to determine the actual total cost from line items & taxes</div>
          </div>
          <div class="step-duration"></div>
        </div>

        <div class="pipeline-connector"></div>

        <div class="pipeline-step" id="step-crm">
          <div class="step-indicator step-waiting">
            <i class="bi bi-hourglass"></i>
          </div>
          <div class="step-content">
            <div class="step-title"><i class="bi bi-database me-1"></i>CRM Agent</div>
            <div class="step-detail text-muted">Generates Expense IDs & builds tabular report</div>
          </div>
          <div class="step-duration"></div>
        </div>

        <div class="pipeline-connector"></div>

        <div class="pipeline-step" id="step-crmVerify">
          <div class="step-indicator step-waiting">
            <i class="bi bi-hourglass"></i>
          </div>
          <div class="step-content">
            <div class="step-title"><i class="bi bi-database-check me-1"></i>CRM Verification</div>
            <div class="step-detail text-muted">Matches against SQL DB &amp; updates status</div>
          </div>
          <div class="step-duration"></div>
        </div>
      </div>

      <div class="pipeline-footer" id="pipeline-footer">
        <div class="d-flex align-items-center gap-2">
          <div class="spinner-border spinner-border-sm text-primary"></div>
          <span class="text-muted small">Pipeline is running...</span>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  // Trigger entrance animation
  requestAnimationFrame(() => overlay.classList.add('show'));
}

function updateOverlayStatus(step, status, detail, duration) {
  const stepEl = document.getElementById(`step-${step}`);
  if (!stepEl) {
    // Handle done/redirect/error states
    const footer = document.getElementById('pipeline-footer');
    if (footer) {
      if (step === 'done' || step === 'redirect') {
        footer.innerHTML = `
          <div class="d-flex align-items-center gap-2 text-success">
            <i class="bi bi-check-circle-fill fs-5"></i>
            <span class="fw-semibold">${detail || 'Pipeline complete!'}</span>
          </div>
          <div class="text-muted small mt-1">Redirecting to review page...</div>
        `;
      } else if (step === 'error') {
        footer.innerHTML = `
          <div class="d-flex align-items-center gap-2 text-danger">
            <i class="bi bi-exclamation-triangle-fill fs-5"></i>
            <span class="fw-semibold">${detail || 'An error occurred'}</span>
          </div>
        `;
      }
    }
    return;
  }

  const indicator = stepEl.querySelector('.step-indicator');
  const detailEl = stepEl.querySelector('.step-detail');
  const durationEl = stepEl.querySelector('.step-duration');

  if (status === 'running') {
    indicator.className = 'step-indicator step-running';
    indicator.innerHTML = '<div class="spinner-border spinner-border-sm"></div>';
    stepEl.classList.add('step-active');
    if (detail) detailEl.textContent = detail;
  } else if (status === 'completed') {
    indicator.className = 'step-indicator step-completed';
    indicator.innerHTML = '<i class="bi bi-check-lg"></i>';
    stepEl.classList.remove('step-active');
    stepEl.classList.add('step-done');
    if (detail) detailEl.textContent = detail;
    if (duration) durationEl.textContent = `${(duration / 1000).toFixed(1)}s`;
  } else if (status === 'failed') {
    indicator.className = 'step-indicator step-failed';
    indicator.innerHTML = '<i class="bi bi-x-lg"></i>';
    if (detail) detailEl.textContent = detail;
  }
}

// =============================================================================
// Auto-dismiss alerts
// =============================================================================
function initAutoAlerts() {
  const alerts = document.querySelectorAll('.alert-dismissible');
  alerts.forEach((alert) => {
    setTimeout(() => {
      const bsAlert = bootstrap.Alert.getOrCreateInstance(alert);
      if (bsAlert) bsAlert.close();
    }, 8000);
  });
}

// =============================================================================
// Utility Functions
// =============================================================================
function getFileIcon(mimeType) {
  if (mimeType === 'application/pdf') return '📄';
  if (mimeType.startsWith('image/')) return '🖼️';
  return '📎';
}

function formatFileSize(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
