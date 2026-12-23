// background.js - MV3 Service Worker for Naukri Auto Clicker
// Tab state machine with storage management and watchdog timers

const SESSION_KEYS = ['isRunning', 'mainTabId', 'activeChildTabId', 'isChildProcessing'];
const LOCAL_KEYS = [
  'speedProfile', 'clickCount', 'dailyCount', 'dailyDate',
  'dailyCap', 'appliedJobIds', 'manualQueue'
];

const DEFAULT_DAILY_CAP = 50;
const MAX_APPLIED_JOB_IDS = 2000;
const CHILD_WATCHDOG_MS = 12000;

// Session storage helpers
async function getSession(keys) {
  const res = await chrome.storage.session.get(keys);
  return res;
}

async function setSession(obj) {
  await chrome.storage.session.set(obj);
}

async function getLocal(keys) {
  const res = await chrome.storage.local.get(keys);
  return res;
}

async function setLocal(obj) {
  await chrome.storage.local.set(obj);
}

// Initialize defaults
async function initializeDefaults() {
  const local = await getLocal(['dailyCap', 'speedProfile', 'dailyDate', 'dailyCount', 'appliedJobIds', 'manualQueue']);
  const updates = {};
  if (local.dailyCap === undefined) updates.dailyCap = DEFAULT_DAILY_CAP;
  if (!local.speedProfile) updates.speedProfile = 'medium';
  if (!local.dailyDate) updates.dailyDate = new Date().toISOString().split('T')[0];
  if (local.dailyCount === undefined) updates.dailyCount = 0;
  if (!local.appliedJobIds) updates.appliedJobIds = [];
  if (!local.manualQueue) updates.manualQueue = [];
  if (Object.keys(updates).length > 0) await setLocal(updates);
  
  const session = await getSession(['isRunning', 'mainTabId', 'activeChildTabId', 'isChildProcessing']);
  const sessionUpdates = {};
  if (session.isRunning === undefined) sessionUpdates.isRunning = false;
  if (session.mainTabId === undefined) sessionUpdates.mainTabId = null;
  if (session.activeChildTabId === undefined) sessionUpdates.activeChildTabId = null;
  if (session.isChildProcessing === undefined) sessionUpdates.isChildProcessing = false;
  if (Object.keys(sessionUpdates).length > 0) await setSession(sessionUpdates);
}

initializeDefaults();

// Watchdog timer management
const watchdogTimers = new Map(); // tabId -> timerId

function clearWatchdog(tabId) {
  const timer = watchdogTimers.get(tabId);
  if (timer) {
    clearTimeout(timer);
    watchdogTimers.delete(tabId);
  }
}

function startWatchdog(childTabId, mainTabId) {
  clearWatchdog(childTabId);
  const timer = setTimeout(async () => {
    console.log('[Background] Watchdog fired for child tab', childTabId);
    await handleChildTimeout(childTabId, mainTabId);
  }, CHILD_WATCHDOG_MS);
  watchdogTimers.set(childTabId, timer);
}

async function handleChildTimeout(childTabId, mainTabId) {
  const session = await getSession(['activeChildTabId', 'mainTabId', 'isChildProcessing']);
  if (session.activeChildTabId !== childTabId || session.mainTabId !== mainTabId) return;
  if (!session.isChildProcessing) return;

  // Save URL to manual queue
  try {
    const tab = await chrome.tabs.get(childTabId);
    const url = tab.url || '';
    if (url.includes('naukri.com')) {
      const local = await getLocal(['manualQueue']);
      const queue = local.manualQueue || [];
      queue.push({ url, reason: 'watchdog_timeout', timestamp: Date.now() });
      await setLocal({ manualQueue: queue.slice(-100) }); // cap queue
    }
  } catch (e) {
    console.error('[Background] Failed to get child tab for queue:', e);
  }

  // Close child tab and reset state
  try {
    await chrome.tabs.remove(childTabId);
  } catch (e) {
    console.log('[Background] Child tab already closed');
  }

  await setSession({ activeChildTabId: null, isChildProcessing: false });
  
  // Notify main tab to resume
  try {
    await chrome.tabs.sendMessage(mainTabId, { action: 'resumeMain' });
  } catch (e) {
    console.log('[Background] Main tab not responding to resume:', e);
  }
}

// Message handlers
async function handleGetRole(sender) {
  const session = await getSession(['isRunning', 'mainTabId', 'activeChildTabId', 'isChildProcessing']);
  const local = await getLocal(['speedProfile', 'clickCount', 'dailyCount', 'dailyCap', 'appliedJobIds', 'manualQueue']);
  
  const tabId = sender.tab.id;
  
  if (session.isRunning && tabId === session.mainTabId) {
    return {
      role: 'main',
      isRunning: true,
      speedProfile: local.speedProfile,
      clickCount: local.clickCount,
      dailyCount: local.dailyCount,
      dailyCap: local.dailyCap,
      appliedJobIds: local.appliedJobIds,
      manualQueue: local.manualQueue
    };
  }
  
  if (session.isRunning && tabId === session.activeChildTabId) {
    return { role: 'child', isChildProcessing: session.isChildProcessing };
  }
  
  return { role: 'idle' };
}

async function handleStart(mainTabId, speed) {
  const session = await getSession(['isRunning']);
  if (session.isRunning) {
    // Already running, just update speed
    await setLocal({ speedProfile: speed });
    try {
      await chrome.tabs.sendMessage(mainTabId, { action: 'updateSpeed', speed });
    } catch (e) {}
    return { status: 'already_running' };
  }

  await setSession({
    isRunning: true,
    mainTabId,
    activeChildTabId: null,
    isChildProcessing: false
  });
  await setLocal({ speedProfile: speed });
  
  return { status: 'started' };
}

async function handleStop() {
  const session = await getSession(['mainTabId', 'activeChildTabId']);
  
  // Close child tab if exists
  if (session.activeChildTabId) {
    clearWatchdog(session.activeChildTabId);
    try {
      await chrome.tabs.remove(session.activeChildTabId);
    } catch (e) {}
  }
  
  await setSession({
    isRunning: false,
    mainTabId: null,
    activeChildTabId: null,
    isChildProcessing: false
  });
  
  // Notify main tab if exists
  if (session.mainTabId) {
    try {
      await chrome.tabs.sendMessage(session.mainTabId, { action: 'stop' });
    } catch (e) {}
  }
  
  return { status: 'stopped' };
}

async function handleReset() {
  await setLocal({ clickCount: 0 });
  return { status: 'reset', clickCount: 0 };
}

async function handleUpdateSpeed(speed) {
  await setLocal({ speedProfile: speed });
  const session = await getSession(['mainTabId', 'isRunning']);
  if (session.isRunning && session.mainTabId) {
    try {
      await chrome.tabs.sendMessage(session.mainTabId, { action: 'updateSpeed', speed });
    } catch (e) {}
  }
  return { status: 'speed_updated', speed };
}

async function handleChildComplete(data) {
  const session = await getSession(['activeChildTabId', 'mainTabId', 'isChildProcessing']);
  if (!session.isChildProcessing || session.activeChildTabId !== data.tabId) {
    return { status: 'ignored' };
  }
  
  clearWatchdog(data.tabId);
  
  const local = await getLocal(['clickCount', 'dailyCount', 'dailyDate', 'appliedJobIds', 'dailyCap']);
  const today = new Date().toISOString().split('T')[0];
  let dailyCount = local.dailyCount || 0;
  if (local.dailyDate !== today) dailyCount = 0;
  
  const updates = {};
  if (data.status === 'applied' && data.jobId) {
    updates.clickCount = (local.clickCount || 0) + 1;
    dailyCount += 1;
    updates.dailyCount = dailyCount;
    updates.dailyDate = today;
    
    const applied = local.appliedJobIds || [];
    if (!applied.includes(data.jobId)) {
      applied.push(data.jobId);
      if (applied.length > MAX_APPLIED_JOB_IDS) applied.shift();
      updates.appliedJobIds = applied;
    }
  }
  
  await setLocal(updates);
  
  // Close child tab
  try {
    await chrome.tabs.remove(data.tabId);
  } catch (e) {}
  
  await setSession({ activeChildTabId: null, isChildProcessing: false });
  
  // Notify main tab to resume
  try {
    await chrome.tabs.sendMessage(session.mainTabId, { action: 'resumeMain' });
  } catch (e) {}
  
  return { status: 'completed' };
}

async function handleQueueManual(data) {
  const local = await getLocal(['manualQueue']);
  const queue = local.manualQueue || [];
  queue.push({ url: data.url, reason: data.reason, timestamp: Date.now() });
  await setLocal({ manualQueue: queue.slice(-100) });
  return { status: 'queued' };
}

// Message listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  (async () => {
    try {
      let response;
      switch (request.action) {
        case 'getRole':
          response = await handleGetRole(sender);
          break;
        case 'start':
          response = await handleStart(sender.tab.id, request.speed);
          break;
        case 'stop':
          response = await handleStop();
          break;
        case 'reset':
          response = await handleReset();
          break;
        case 'updateSpeed':
          response = await handleUpdateSpeed(request.speed);
          break;
        case 'childComplete':
          response = await handleChildComplete({ ...request, tabId: sender.tab.id });
          break;
        case 'queueManual':
          response = await handleQueueManual(request);
          break;
        default:
          response = { error: 'unknown_action' };
      }
      sendResponse(response);
    } catch (e) {
      console.error('[Background] Error handling message:', e);
      sendResponse({ error: e.message });
    }
  })();
  return true; // async response
});

// Tab event listeners
chrome.tabs.onCreated.addListener(async (tab) => {
  const session = await getSession(['isRunning', 'mainTabId', 'activeChildTabId', 'isChildProcessing']);
  
  if (!session.isRunning || !session.mainTabId) return;
  if (!tab.openerTabId || tab.openerTabId !== session.mainTabId) return;
  
  if (session.activeChildTabId && session.isChildProcessing) {
    // Already have a child tab - close the new one immediately
    console.log('[Background] Closing extra child tab:', tab.id);
    try {
      await chrome.tabs.remove(tab.id);
    } catch (e) {}
    return;
  }
  
  // This is our new child tab
  console.log('[Background] New child tab detected:', tab.id);
  await setSession({ activeChildTabId: tab.id, isChildProcessing: true });
  startWatchdog(tab.id, session.mainTabId);
  
  // Immediately restore focus to main tab
  try {
    await chrome.tabs.update(session.mainTabId, { active: true });
  } catch (e) {
    console.log('[Background] Failed to restore focus to main tab:', e);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) => {
  const session = await getSession(['mainTabId', 'activeChildTabId', 'isChildProcessing', 'isRunning']);
  
  if (tabId === session.mainTabId) {
    console.log('[Background] Main tab closed, stopping automation');
    // Close child tab if exists
    if (session.activeChildTabId) {
      clearWatchdog(session.activeChildTabId);
      try {
        await chrome.tabs.remove(session.activeChildTabId);
      } catch (e) {}
    }
    await setSession({
      isRunning: false,
      mainTabId: null,
      activeChildTabId: null,
      isChildProcessing: false
    });
  } else if (tabId === session.activeChildTabId) {
    console.log('[Background] Child tab closed');
    clearWatchdog(tabId);
    await setSession({ activeChildTabId: null, isChildProcessing: false });
    // Notify main tab to resume
    if (session.mainTabId) {
      try {
        await chrome.tabs.sendMessage(session.mainTabId, { action: 'resumeMain' });
      } catch (e) {}
    }
  }
});

// Handle tab updates (navigation in child tab)
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const session = await getSession(['activeChildTabId', 'mainTabId', 'isChildProcessing']);
  
  if (!session.isChildProcessing || tabId !== session.activeChildTabId) return;
  
  // If child tab navigates away from naukri.com, treat as completion
  if (changeInfo.url && !changeInfo.url.includes('naukri.com')) {
    console.log('[Background] Child tab navigated away from Naukri');
    await handleChildComplete({
      tabId,
      status: 'queued',
      url: changeInfo.url
    });
  }
});

// Periodic cleanup of old appliedJobIds (optional, keep size bounded)
setInterval(async () => {
  const local = await getLocal(['appliedJobIds']);
  if (local.appliedJobIds && local.appliedJobIds.length > MAX_APPLIED_JOB_IDS) {
    await setLocal({ appliedJobIds: local.appliedJobIds.slice(-MAX_APPLIED_JOB_IDS) });
  }
}, 5 * 60 * 1000); // every 5 minutes

console.log('[Background] Service worker initialized');