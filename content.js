// content.js - Naukri Auto Clicker (Stage 1)
// Dual-mode execution: main tab (list scanning) + child tab (detail page handling)

let runId = 0;
const activeTimers = new Set();
let role = 'idle'; // 'main' | 'child' | 'idle'
let isRunning = false;
let clickCount = 0;
let noButtonCount = 0;
const MAX_NO_BUTTON_ATTEMPTS = 5;
let actionsSinceBreak = 0;
let speedProfile = 'medium';

const SPEEDS = {
  fast: { min: 400, max: 800 },
  medium: { min: 800, max: 1500 },
  safe: { min: 1500, max: 3000 }
};

// Persistent state (from background)
let dailyCount = 0;
let dailyCap = 50;
let appliedJobIds = [];
let manualQueue = [];

// Child mode state
let childObserver = null;
let childCompleted = false;

function getRandomDelay(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function schedule(fn, delay, currentRunId) {
  if (currentRunId !== runId) return null;
  const timerId = setTimeout(() => {
    activeTimers.delete(timerId);
    if (currentRunId === runId) fn();
  }, delay);
  activeTimers.add(timerId);
  return timerId;
}

function clearAllTimers() {
  for (const timerId of activeTimers) {
    clearTimeout(timerId);
  }
  activeTimers.clear();
}

function stopRun() {
  runId++;
  clearAllTimers();
  isRunning = false;
  if (childObserver) {
    childObserver.disconnect();
    childObserver = null;
  }
}

function simulateHumanClick(element) {
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2 + (Math.random() * 8 - 4);
  const y = rect.top + rect.height / 2 + (Math.random() * 8 - 4);

  const commonProps = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: x,
    clientY: y,
    screenX: x + window.screenX,
    screenY: y + window.screenY,
    button: 0,
    buttons: 1,
  };

  element.dispatchEvent(new PointerEvent('pointerdown', { ...commonProps, pointerId: 1, pointerType: 'mouse' }));
  element.dispatchEvent(new MouseEvent('mousedown', commonProps));

  const pressDuration = getRandomDelay(30, 90);
  const currentRunId = runId;
  schedule(() => {
    if (currentRunId !== runId) return;
    element.dispatchEvent(new PointerEvent('pointerup', { ...commonProps, pointerId: 1, pointerType: 'mouse', buttons: 0 }));
    element.dispatchEvent(new MouseEvent('mouseup', { ...commonProps, buttons: 0 }));
    element.dispatchEvent(new MouseEvent('click', { ...commonProps, buttons: 0 }));
  }, pressDuration, currentRunId);
}

function extractJobId(card) {
  // Try data-job-id first
  const dataJobId = card.getAttribute('data-job-id');
  if (dataJobId) return dataJobId;

  // Try jobTuple data attribute
  const jobTuple = card.getAttribute('data-job-tuple') || card.getAttribute('data-tuple');
  if (jobTuple) return jobTuple;

  // Try to find job ID in href of job link
  const jobLink = card.querySelector('a[href*="/job-listings/"]');
  if (jobLink) {
    const match = jobLink.href.match(/\/job-listings-[^/]+-(\d+)/);
    if (match) return match[1];
  }

  // Try any numeric ID in links
  const allLinks = card.querySelectorAll('a[href]');
  for (const link of allLinks) {
    const match = link.href.match(/\/(\d{6,})(?:\?|$)/);
    if (match) return match[1];
  }

  return null;
}

function isExcludedButton(btn) {
  const text = (btn.innerText || btn.textContent || '').toLowerCase().trim();
  const excludedTexts = [
    'apply on company site',
    'applied',
    'interest shared',
    'you have already applied',
    'already applied'
  ];
  return excludedTexts.some(excluded => text.includes(excluded));
}

function isTargetButton(btn) {
  if (btn.dataset.acProcessed === 'true') return false;
  if (btn.disabled) return false;
  if (isExcludedButton(btn)) return false;

  const text = (btn.innerText || btn.textContent || '').toLowerCase().trim();
  const isShareInterest = btn.classList.contains('share-interest') || text === 'share interest';
  const isApply = text === 'apply' || text === 'apply now';

  if (!isShareInterest && !isApply) return false;

  const isVisible = btn.offsetWidth > 0 && btn.offsetHeight > 0;
  const isEnabled = !btn.disabled && !btn.classList.contains('applied') && !btn.classList.contains('disabled');

  return isVisible && isEnabled;
}

function findJobCard(btn) {
  // Find closest job card container
  let el = btn.closest('[data-job-id], [data-job-tuple], [data-tuple], .jobTuple, .srp-jobtuple-wrapper, .cust-job-tuple, article, .job-card, [class*="job-"][class*="tuple"], [class*="tuple"][class*="job"]');
  if (!el) {
    // Fallback: look for parent with job-like structure
    el = btn.closest('div[class*="job"], article, li, .card');
  }
  return el;
}

function findEligibleButton() {
  // Check both class-specific buttons and fallback text matchers
  const candidateButtons = Array.from(document.querySelectorAll('button.share-interest, button, a[role="button"], div[role="button"], a.btn, button.btn'));
  
  for (const btn of candidateButtons) {
    if (isTargetButton(btn)) {
      return btn;
    }
  }
  return null;
}

async function broadcastState() {
  try {
    await chrome.runtime.sendMessage({ action: 'broadcastState', clickCount, isRunning, speedProfile });
  } catch (e) {}
}

// Main mode functions
async function clickNextButton(currentRunId) {
  if (currentRunId !== runId) return;
  if (!isRunning) return;

  // Check daily cap
  if (dailyCount >= dailyCap) {
    console.log('[Content] Daily cap reached:', dailyCount, '/', dailyCap);
    stopRun();
    try {
      await chrome.runtime.sendMessage({ action: 'dailyCapReached' });
    } catch (e) {}
    broadcastState();
    return;
  }

  const target = findEligibleButton();
  const currentSpeed = SPEEDS[speedProfile] || SPEEDS.medium;

  if (target) {
    noButtonCount = 0;
    target.dataset.acProcessed = 'true';

    const jobCard = findJobCard(target);
    const jobId = jobCard ? extractJobId(jobCard) : null;
    
    if (jobId && appliedJobIds.includes(jobId)) {
      console.log('[Content] Job already applied, skipping:', jobId);
      schedule(clickNextButton, getRandomDelay(currentSpeed.min, currentSpeed.max), currentRunId);
      return;
    }

    // Check for "apply on company site" - queue for manual
    const text = (target.innerText || target.textContent || '').toLowerCase().trim();
    if (text.includes('apply on company site')) {
      const url = window.location.href;
      try {
        await chrome.runtime.sendMessage({ action: 'queueManual', url, reason: 'company_site_redirect' });
      } catch (e) {}
      if (jobId) {
        appliedJobIds.push(jobId);
        if (appliedJobIds.length > 2000) appliedJobIds.shift();
      }
      schedule(clickNextButton, getRandomDelay(currentSpeed.min, currentSpeed.max), currentRunId);
      return;
    }

    // Smooth scroll target button to middle of screen
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });

    const scrollPause = getRandomDelay(250, 450);
    schedule(() => {
      if (currentRunId !== runId) return;
      if (!isRunning) return;
      simulateHumanClick(target);
      clickCount++;
      actionsSinceBreak++;
      broadcastState();

      // If jobId, track it optimistically (will be confirmed by child or background)
      if (jobId && !appliedJobIds.includes(jobId)) {
        appliedJobIds.push(jobId);
        if (appliedJobIds.length > 2000) appliedJobIds.shift();
      }

      // Check for human break every 12-15 actions
      if (actionsSinceBreak >= 12 + Math.floor(Math.random() * 4)) {
        actionsSinceBreak = 0;
        const breakDuration = getRandomDelay(25000, 60000);
        console.log('[Content] Taking human break for', breakDuration, 'ms');
        try {
          await chrome.runtime.sendMessage({ action: 'breakStart' });
        } catch (e) {}
        schedule(() => {
          if (currentRunId !== runId) return;
          try {
            chrome.runtime.sendMessage({ action: 'breakEnd' });
          } catch (e) {}
          clickNextButton(currentRunId);
        }, breakDuration, currentRunId);
        return;
      }

      const nextDelay = getRandomDelay(currentSpeed.min, currentSpeed.max);
      // Pause briefly to allow background to detect child tab
      schedule(() => {
        if (currentRunId !== runId) return;
        clickNextButton(currentRunId);
      }, nextDelay + 400, currentRunId);
    }, scrollPause, currentRunId);
  } else {
    noButtonCount++;

    if (noButtonCount <= MAX_NO_BUTTON_ATTEMPTS) {
      // Gentle auto-scroll down to trigger lazy loading / infinite scroll
      window.scrollBy({ top: 400, behavior: 'smooth' });
      schedule(clickNextButton, getRandomDelay(1000, 1800), currentRunId);
    } else {
      // Auto-stop after consecutive unsuccessful attempts
      stopRun();
      broadcastState();
    }
  }
}

// Child mode functions
function initChildObserver() {
  if (childObserver) childObserver.disconnect();
  childCompleted = false;

  childObserver = new MutationObserver((mutations) => {
    if (childCompleted) return;
    
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        // Check for confirmation messages or buttons
        checkChildCompletion();
      }
    }
  });

  childObserver.observe(document.body, {
    childList: true,
    subtree: true
  });

  // Initial check
  checkChildCompletion();
}

function checkChildCompletion() {
  if (childCompleted) return;

  // Look for "Apply" or "Share Interest" buttons to click (in case they appear after load)
  const targetBtn = findEligibleButton();
  if (targetBtn && !targetBtn.dataset.acChildClicked) {
    targetBtn.dataset.acChildClicked = 'true';
    console.log('[Child] Clicking button on detail page');
    simulateHumanClick(targetBtn);
    // Wait a bit then check for confirmation
    schedule(() => checkChildCompletion(), 1500, runId);
    return;
  }

  // Check for confirmation states
  const bodyText = document.body.innerText || '';
  const lowerText = bodyText.toLowerCase();
  
  const appliedPatterns = [
    'applied',
    'interest shared',
    'you have successfully applied',
    'application submitted',
    'successfully applied'
  ];

  for (const pattern of appliedPatterns) {
    if (lowerText.includes(pattern)) {
      console.log('[Child] Detected confirmation:', pattern);
      childCompleted = true;
      const jobCard = document.querySelector('[data-job-id], [data-job-tuple], [data-tuple], .jobTuple, article');
      const jobId = jobCard ? extractJobId(jobCard) : null;
      chrome.runtime.sendMessage({
        action: 'childComplete',
        status: 'applied',
        jobId,
        tabId: null // will be filled by background from sender
      });
      return;
    }
  }

  // Check for chatbot or external redirect
  const hasChatbot = document.querySelector('[class*="chatbot"], [class*="chat-bot"], [id*="chatbot"], [id*="chat-bot"], .screening-chat, [class*="screening"]');
  const hasExternalRedirect = window.location.href.includes('company') && !window.location.href.includes('naukri.com');
  
  if (hasChatbot || hasExternalRedirect) {
    console.log('[Child] Detected chatbot or external redirect');
    childCompleted = true;
    chrome.runtime.sendMessage({
      action: 'childComplete',
      status: 'queued',
      url: window.location.href,
      tabId: null
    });
    return;
  }
}

// Message handler
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  (async () => {
    try {
      let response;
      switch (request.action) {
        case 'start':
          if (role !== 'main') {
            response = { status: 'not_main_tab', role };
            break;
          }
          if (request.speed && SPEEDS[request.speed]) {
            speedProfile = request.speed;
            await chrome.storage.local.set({ speedProfile });
          }
          if (!isRunning) {
            isRunning = true;
            noButtonCount = 0;
            actionsSinceBreak = 0;
            clickNextButton(runId);
          }
          response = { status: 'started', clickCount };
          break;

        case 'stop':
          if (role === 'main') {
            stopRun();
            await chrome.storage.local.set({ isRunning: false });
          }
          response = { status: 'stopped', clickCount };
          break;

        case 'reset':
          if (role === 'main') {
            clickCount = 0;
            await chrome.storage.local.set({ clickCount: 0 });
          }
          response = { status: 'reset', clickCount: 0 };
          break;

        case 'updateSpeed':
          if (role === 'main' && SPEEDS[request.speed]) {
            speedProfile = request.speed;
            await chrome.storage.local.set({ speedProfile });
          }
          response = { status: 'speed_updated', speed: speedProfile };
          break;

        case 'resumeMain':
          if (role === 'main' && isRunning) {
            clickNextButton(runId);
          }
          response = { status: 'resumed' };
          break;

        case 'getStatus':
          response = { isRunning, clickCount, speedProfile, role };
          break;

        default:
          response = { error: 'unknown_action' };
      }
      sendResponse(response);
    } catch (e) {
      console.error('[Content] Error handling message:', e);
      sendResponse({ error: e.message });
    }
  })();
  return true;
});

// Initialize: ask background for role
async function initialize() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'getRole' });
    role = response.role || 'idle';
    speedProfile = response.speedProfile || 'medium';
    clickCount = response.clickCount || 0;
    dailyCount = response.dailyCount || 0;
    dailyCap = response.dailyCap || 50;
    appliedJobIds = response.appliedJobIds || [];
    manualQueue = response.manualQueue || [];

    console.log('[Content] Initialized with role:', role, 'isRunning:', response.isRunning);

    if (role === 'main' && response.isRunning) {
      isRunning = true;
      noButtonCount = 0;
      actionsSinceBreak = 0;
      clickNextButton(runId);
    } else if (role === 'child') {
      // Small delay to let page settle
      setTimeout(() => {
        initChildObserver();
      }, 500);
    }
  } catch (e) {
    console.error('[Content] Failed to initialize:', e);
    role = 'idle';
  }
}

// Listen for storage changes (e.g., speed updates from popup)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.speedProfile) {
      speedProfile = changes.speedProfile.newValue;
    }
    if (changes.clickCount && role === 'main') {
      clickCount = changes.clickCount.newValue;
    }
  }
});

initialize();