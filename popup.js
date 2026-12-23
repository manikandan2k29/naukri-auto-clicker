const clickCountEl = document.getElementById('clickCount');
const statusBadgeEl = document.getElementById('statusBadge');
const statusTextEl = document.getElementById('statusText');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const resetBtn = document.getElementById('resetBtn');
const speedBtns = document.querySelectorAll('.speed-btn');
const dailyCountEl = document.getElementById('dailyCount');
const dailyCapEl = document.getElementById('dailyCap');
const queuedCountEl = document.getElementById('queuedCount');

let selectedSpeed = 'medium';

// Sync popup with content script / local storage state
async function syncUI() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // Load saved settings from local storage
  const local = await chrome.storage.local.get([
    'speedProfile', 'clickCount', 'isRunning',
    'dailyCount', 'dailyCap', 'manualQueue'
  ]);

  if (local.clickCount !== undefined) clickCountEl.textContent = local.clickCount;
  if (local.dailyCount !== undefined) dailyCountEl.textContent = local.dailyCount;
  if (local.dailyCap !== undefined) dailyCapEl.textContent = local.dailyCap;
  if (local.manualQueue !== undefined) queuedCountEl.textContent = local.manualQueue.length;

  if (local.speedProfile) {
    selectedSpeed = local.speedProfile;
    updateSpeedButtonsUI(selectedSpeed);
  }

  if (!tab?.id) {
    updateOffPageUI();
    return;
  }

  // Check if tab is on Naukri
  if (!tab.url || !tab.url.includes('naukri.com')) {
    updateOffPageUI();
    return;
  }

  // Get status from content script
  chrome.tabs.sendMessage(tab.id, { action: 'getStatus' }, (response) => {
    if (chrome.runtime.lastError || !response) {
      // Content script not ready or not on Naukri page
      updateOffPageUI();
      return;
    }

    updateRunningUI(response.isRunning, response.role);
    if (response.clickCount !== undefined) clickCountEl.textContent = response.clickCount;
    if (response.speedProfile) updateSpeedButtonsUI(response.speedProfile);
  });
}

function updateRunningUI(isRunning, role = 'main') {
  statusBadgeEl.classList.remove('active', 'paused', 'cap-reached', 'off-page');
  
  if (isRunning) {
    statusTextEl.textContent = 'Active';
    statusBadgeEl.classList.add('active');
    startBtn.style.display = 'none';
    stopBtn.style.display = 'flex';
  } else {
    // Check if paused (break) or cap reached
    // For now, show Idle; content script will send break status if needed
    statusTextEl.textContent = 'Idle';
    startBtn.style.display = 'flex';
    stopBtn.style.display = 'none';
  }
}

function updateOffPageUI() {
  statusBadgeEl.classList.remove('active', 'paused', 'cap-reached');
  statusBadgeEl.classList.add('off-page');
  statusTextEl.textContent = 'Off-page';
  startBtn.style.display = 'flex';
  stopBtn.style.display = 'none';
}

function updateSpeedButtonsUI(speed) {
  selectedSpeed = speed;
  speedBtns.forEach((btn) => {
    if (btn.dataset.speed === speed) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
}

// Speed button clicks - update both local storage AND background
speedBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const speed = btn.dataset.speed;
    updateSpeedButtonsUI(speed);
    chrome.storage.local.set({ speedProfile: speed });
    // Send to background to propagate to main tab
    chrome.runtime.sendMessage({ action: 'updateSpeed', speed });
  });
});

startBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  chrome.tabs.sendMessage(tab.id, { action: 'start', speed: selectedSpeed }, (response) => {
    if (chrome.runtime.lastError) {
      statusTextEl.textContent = 'Open Naukri';
      statusBadgeEl.classList.add('off-page');
    } else if (response) {
      updateRunningUI(true);
      if (response.clickCount !== undefined) clickCountEl.textContent = response.clickCount;
    }
  });
});

stopBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  chrome.tabs.sendMessage(tab.id, { action: 'stop' }, (response) => {
    if (!chrome.runtime.lastError && response) {
      updateRunningUI(false);
      if (response.clickCount !== undefined) clickCountEl.textContent = response.clickCount;
    }
  });
  
  // Also tell background to stop completely
  chrome.runtime.sendMessage({ action: 'stop' });
});

resetBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.storage.local.set({ clickCount: 0 });
  clickCountEl.textContent = '0';

  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { action: 'reset' });
  }
});

// Listen for storage changes to update UI in real-time
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.clickCount) clickCountEl.textContent = changes.clickCount.newValue;
    if (changes.dailyCount) dailyCountEl.textContent = changes.dailyCount.newValue;
    if (changes.dailyCap) dailyCapEl.textContent = changes.dailyCap.newValue;
    if (changes.manualQueue) queuedCountEl.textContent = changes.manualQueue.newValue.length;
    if (changes.speedProfile) {
      selectedSpeed = changes.speedProfile.newValue;
      updateSpeedButtonsUI(selectedSpeed);
    }
  }
});

// Periodic sync while popup is open to keep live counter moving
setInterval(syncUI, 1000);
syncUI();