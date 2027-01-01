import { createTracker } from './tracker.js';

// Listeners must be registered as soon as the worker starts, or Chrome drops the event
// that woke it.
createTracker(chrome).listen();
