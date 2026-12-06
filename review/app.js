'use strict';

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbw4oAywC_DbPqxmgb4Yf1iBed2Bk5x_Kjqj4PymsNyUp_wehe9uKtRcIA8eG6g6-WPb/exec';
const MAX_PHOTOS = 3;
const MAX_PHOTO_BYTES = 750 * 1024;
const MAX_VIDEO_BYTES = 10 * 1024 * 1024;
const form = document.getElementById('feedbackForm');
const el = id => document.getElementById(id);

const photos = [];
let selectedVideo = null;
let previewUrl = null;
let pendingId = null;
let pendingFingerprint = null;
let busy = false;
let camera = null;

const preparedMedia = new WeakMap();

function showStatus(message, type) {
  const box = el('formStatus');
  box.textContent = message;
  box.className = type;
  box.hidden = false;
  box.focus();
}

function toBase64(file) {
  if (!preparedMedia.has(file)) {
    const promise = new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () =>
        resolve(String(reader.result).split(',')[1]);

      reader.onerror = () =>
        reject(new Error('Could not read the attachment. Please try again.'));

      reader.onabort = () =>
        reject(new Error('Attachment preparation was cancelled.'));

      reader.readAsDataURL(file);
    });

    preparedMedia.set(file, promise);
    promise.catch(() => preparedMedia.delete(file));
  }

  return preparedMedia.get(file);
}

function clearVideo() {
  selectedVideo = null;

  const preview = el('videoPreview');
  preview.pause();
  preview.removeAttribute('src');
  preview.load();
  preview.hidden = true;

  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;

  el('videoUpload').value = '';
  el('videoFileName').textContent = '';
  el('removeVideo').hidden = true;
}

function selectVideo(file) {
  const mime = (file.type || '').split(';')[0];

  if (
    !/\.(mp4|mov|webm)$/i.test(file.name) ||
    (mime && !['video/mp4', 'video/quicktime', 'video/webm'].includes(mime))
  ) {
    showStatus('Please choose an MP4, MOV or WebM video.', 'error');
    return;
  }

  if (!file.size || file.size > MAX_VIDEO_BYTES) {
    showStatus('Please choose a video smaller than 10 MB.', 'error');
    return;
  }

  clearVideo();
  selectedVideo = file;
  previewUrl = URL.createObjectURL(file);

  el('videoPreview').src = previewUrl;
  el('videoPreview').hidden = false;
  el('removeVideo').hidden = false;

  el('videoFileName').textContent =
    `${file.name} · ${(file.size / 1048576).toFixed(1)} MB`;

  // Prepare before Submit to reduce submit-time work.
  toBase64(file).catch(() => {
    if (selectedVideo === file) {
      showStatus('Could not prepare the video. Please select it again.', 'error');
    }
  });
}

el('chooseVideo').addEventListener('click', () => {
  if (busy) return;
  cancelCamera();
  el('videoUpload').click();
});

el('videoUpload').addEventListener('change', event => {
  const file = event.target.files[0];
  if (file) selectVideo(file);
});

el('removeVideo').addEventListener('click', clearVideo);

const themeToggle = el('themeToggle');
themeToggle.addEventListener('click', () => {
  const root = document.documentElement;
  const light = root.dataset.theme === 'dark';
  root.dataset.theme = light ? 'light' : 'dark';
  themeToggle.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
});

const ratingLabels = ['Select your rating', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
form.querySelectorAll('[name="rating"]').forEach(input => {
  input.addEventListener('change', () => {
    el('ratingText').textContent = ratingLabels[input.value];
  });
});

function updateProjectType() {
  const other = el('service').value === 'Other';
  el('otherServiceText').hidden = !other;
  el('otherServiceLabel').hidden = !other;
  el('otherServiceText').required = other;
  if (!other) el('otherServiceText').value = '';
}
el('service').addEventListener('change', updateProjectType);
el('previewNotice').hidden = Boolean(APPS_SCRIPT_URL);

function updatePhotoCount() {
  el('openPhotoCamera').disabled = photos.length >= MAX_PHOTOS;
  el('photoCount').textContent = photos.length ? `${photos.length} of ${MAX_PHOTOS} photos attached` : '';
}

function removePhoto(photo) {
  photos.splice(photos.indexOf(photo), 1);
  URL.revokeObjectURL(photo.url);
  photo.item.remove();
  updatePhotoCount();
}

function addPhoto(file) {
  const item = document.createElement('li');
  const image = document.createElement('img');
  const remove = document.createElement('button');
  const photo = { file, item, url: URL.createObjectURL(file) };
  image.src = photo.url;
  image.alt = 'Captured project photo';
  remove.type = 'button';
  remove.className = 'text-button';
  remove.textContent = 'Remove photo';
  remove.addEventListener('click', () => {
    removePhoto(photo);
    el('openPhotoCamera').focus();
  });
  item.append(image, remove);
  photos.push(photo);
  el('photoList').append(item);
  updatePhotoCount();
}

async function encodePhoto(video) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

  for (const quality of [0.84, 0.66, 0.48]) {
    const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (image?.type === 'image/jpeg' && image.size <= MAX_PHOTO_BYTES) {
      return new File([image], `Project_${Date.now()}.jpg`, { type: image.type });
    }
  }
  throw new Error('This photo could not be prepared. Please take it again.');
}

el('capturePhoto').addEventListener('click', async () => {
  const state = camera;
  const video = el('cameraLive');
  if (state?.mode !== 'photo' || !video.videoWidth || photos.length >= MAX_PHOTOS) return;

  el('capturePhoto').disabled = true;
  el('cameraStatus').textContent = 'Preparing your photo…';
  try {
    const photo = await encodePhoto(video);
    if (camera === state) {
      releaseCamera(state);
      addPhoto(photo);
      if (el('openPhotoCamera').disabled) photos.at(-1).item.querySelector('button').focus();
    }
  } catch (error) {
    if (camera === state) {
      el('capturePhoto').disabled = false;
      el('cameraStatus').textContent = error.message;
    }
  }
});

// Camera preview is shared by photo capture and video recording.
function releaseCamera(state) {
  clearTimeout(state.timer);
  clearInterval(state.ticker);

  if (state.stream) {
    state.stream.getTracks().forEach(track => track.stop());
  }

  if (camera !== state) return;

  camera = null;
  el('cameraLive').srcObject = null;
  el('cameraPanel').close();
}

function cancelCamera() {
  const state = camera;
  if (!state) return;

  state.use = false;

  if (state.recorder && state.recorder.state !== 'inactive') {
    state.recorder.stop();
  }

  releaseCamera(state);
}

async function openCamera(mode) {
  if (busy || camera) return;

  const isPhoto = mode === 'photo';
  if (
    !window.isSecureContext ||
    !navigator.mediaDevices?.getUserMedia ||
    (!isPhoto && !window.MediaRecorder)
  ) {
    showStatus('Open this form in a browser over HTTPS or localhost to use your camera.', 'error');
    return;
  }

  const state = { mode, use: false, chunks: [], bytes: 0 };
  camera = state;
  const captureButton = el(isPhoto ? 'capturePhoto' : 'startRecording');

  el('cameraTitle').textContent = isPhoto ? 'Take a project photo' : 'Record a testimonial';
  el('capturePhoto').hidden = !isPhoto;
  el('startRecording').hidden = isPhoto;
  el('stopRecording').hidden = true;
  el('stopRecording').disabled = false;
  captureButton.disabled = true;
  el('cameraStatus').textContent = isPhoto
    ? 'Allow camera access to take a photo.'
    : 'Allow camera and microphone access to record a video.';
  el('cameraPanel').showModal();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: isPhoto
        ? { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }
        : { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 },
            frameRate: { ideal: 20, max: 24 } },
      audio: !isPhoto
    });

    // Permission may be granted after the dialog has closed.
    if (camera !== state) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }

    state.stream = stream;
    el('cameraLive').srcObject = stream;
    await el('cameraLive').play();
    if (camera !== state) return;

    captureButton.disabled = false;
    el('cameraStatus').textContent = isPhoto
      ? 'Frame your project, then tap Capture photo.'
      : 'Camera ready. Start recording when you are ready. Maximum 60 seconds.';
  } catch (error) {
    if (camera !== state) return;
    releaseCamera(state);
    const messages = {
      NotAllowedError: isPhoto
        ? 'Allow camera access in your browser settings and try again.'
        : 'Allow camera and microphone access in your browser settings and try again.',
      NotFoundError: isPhoto ? 'No camera was found on this device.' : 'No camera or microphone was found.',
      NotReadableError: 'Your camera or microphone may be in use. Close the other app and try again.'
    };
    showStatus(messages[error.name] || 'Could not open the camera. Please try again.', 'error');
  }
}

el('openPhotoCamera').addEventListener('click', () => openCamera('photo'));
el('openCamera').addEventListener('click', () => openCamera('video'));
el('cameraPanel').addEventListener('cancel', event => {
  event.preventDefault();
  cancelCamera();
});

function stopRecording() {
  const state = camera;

  if (state?.recorder?.state === 'recording') {
    el('stopRecording').disabled = true;
    el('cameraStatus').textContent = 'Preparing your video…';
    clearTimeout(state.timer);
    clearInterval(state.ticker);
    state.recorder.stop();
  }
}

el('startRecording').addEventListener('click', () => {
  const state = camera;
  if (state?.mode !== 'video' || !state.stream || state.recorder) return;

  try {
    const mimeType = [
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4'
    ].find(type => MediaRecorder.isTypeSupported(type));

    if (!mimeType) throw new Error('Unsupported recording format.');

    const recorder = new MediaRecorder(state.stream, {
      mimeType,
      videoBitsPerSecond: 650000,
      audioBitsPerSecond: 64000
    });

    state.recorder = recorder;
    state.use = true;

    recorder.ondataavailable = event => {
      if (!event.data.size) return;

      state.chunks.push(event.data);
      state.bytes += event.data.size;

      if (state.bytes >= 9 * 1024 * 1024 && camera === state) {
        stopRecording();
      }
    };

    recorder.onerror = () => {
      state.use = false;
      if (recorder.state !== 'inactive') recorder.stop();

      if (camera === state) {
        releaseCamera(state);
        showStatus('Recording failed. Please try again.', 'error');
      }
    };

    recorder.onstop = () => {
      const useVideo = state.use && camera === state;
      const blob = new Blob(state.chunks, {
        type: recorder.mimeType || mimeType
      });

      state.chunks = [];
      releaseCamera(state);

      if (!useVideo) return;

      const type = blob.type.split(';')[0];
      const extension = type === 'video/mp4' ? 'mp4' : 'webm';

      selectVideo(new File(
        [blob],
        `Feedback_${Date.now()}.${extension}`,
        { type }
      ));
    };

    recorder.start(1000);

    el('startRecording').hidden = true;
    el('stopRecording').hidden = false;

    const startedAt = Date.now();
    const updateTimer = () => {
      const seconds = Math.floor((Date.now() - startedAt) / 1000);
      el('cameraStatus').textContent =
        `Recording: ${seconds}s / 60s — click Stop & use video.`;
    };

    updateTimer();
    state.ticker = setInterval(updateTimer, 1000);
    state.timer = setTimeout(stopRecording, 60000);
  } catch (error) {
    state.use = false;
    releaseCamera(state);
    showStatus('Recording could not start. Choose a saved video.', 'error');
  }
});

el('stopRecording').addEventListener('click', stopRecording);
el('cancelCamera').addEventListener('click', cancelCamera);

// ========================================
// SUBMISSION
// ========================================

async function send(payload) {
  const response = await fetch(APPS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify(payload),
    redirect: 'follow',
    credentials: 'omit'
  });

  if (!response.ok) {
    throw new Error(`Server returned HTTP ${response.status}.`);
  }

  const text = await response.text();

  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Invalid server response. Check the deployment URL.');
  }
}

function resetFeedback() {
  form.reset();
  clearVideo();
  while (photos.length) removePhoto(photos.at(-1));
  updateProjectType();
  el('ratingText').textContent = ratingLabels[0];

  pendingId = null;
  pendingFingerprint = null;
}

form.addEventListener('submit', async event => {
  event.preventDefault();

  if (busy) return;

  if (camera) {
    showStatus(
      'Stop and use your recording, or cancel the camera before submitting.',
      'warning'
    );
    return;
  }

  if (!form.reportValidity()) return;

  const payload = {
    name: el('clientName').value.trim(),
    city: el('city').value.trim(),
    projectReference: el('projectReference').value.trim(),
    service: el('service').value,
    otherService: el('otherServiceText').value.trim(),
    rating: Number(form.querySelector('[name="rating"]:checked')?.value),
    feedback: el('likesText').value.trim(),
    suggestions: el('suggestionsText').value.trim(),
    consent: el('marketingConsent').checked
  };

  if (!payload.name || !payload.city || !payload.feedback || !payload.rating ||
      (payload.service === 'Other' && !payload.otherService)) {
    showStatus('Please complete all required fields.', 'error');
    return;
  }

  const video = selectedVideo;
  const attachments = [...photos.map(photo => photo.file), ...(video ? [video] : [])];
  const fingerprint = JSON.stringify([
    payload, attachments.map(file => [file.name, file.size, file.lastModified])
  ]);

  if (fingerprint !== pendingFingerprint) {
    pendingId = window.crypto?.randomUUID
      ? window.crypto.randomUUID()
      : `fb-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    pendingFingerprint = fingerprint;
  }

  payload.submissionId = pendingId;
  busy = true;

  const controls = [...form.querySelectorAll('input,textarea,select,button')];
  const previousDisabled = controls.map(control => control.disabled);
  controls.forEach(control => control.disabled = true);

  el('formStatus').hidden = true;
  el('submitBtn').textContent =
    attachments.length ? 'Preparing attachments…' : 'Saving feedback…';

  try {
    payload.photos = await Promise.all(photos.map(async ({ file }) => ({
      base64: await toBase64(file)
    })));
    if (video) {
      const extension = video.name.split('.').pop().toLowerCase();
      const mimeType = video.type.split(';')[0] || {
        mp4: 'video/mp4',
        mov: 'video/quicktime',
        webm: 'video/webm'
      }[extension];
      payload.video = { base64: await toBase64(video), mimeType };
    }

    if (!APPS_SCRIPT_URL) {
      const mediaSummary = `${payload.photos.length} photo(s) and ${payload.video ? '1 video' : 'no video'}`;
      showStatus(`Preview complete. Form validated with ${mediaSummary}. Nothing was sent to Google Sheets or Drive.`, 'success');
      return;
    }

    el('submitBtn').textContent = 'Saving feedback…';
    const result = await send(payload);

    if (
      !result ||
      result.status !== 'success' ||
      result.saved !== true ||
      result.submissionId !== payload.submissionId
    ) {
      throw new Error(result?.message || 'Feedback was not saved.');
    }

    resetFeedback();
    showStatus('Thank you. Your feedback has been saved.', 'success');
  } catch (error) {
    console.error(error);
    showStatus(
      error.message ||
      'Could not confirm saving. Your form is retained. Please retry.',
      'error'
    );
  } finally {
    busy = false;
    controls.forEach((control, index) => {
      control.disabled = previousDisabled[index];
    });

    updatePhotoCount();
    el('submitBtn').textContent = 'Send feedback';
  }
});

window.addEventListener('pagehide', cancelCamera);