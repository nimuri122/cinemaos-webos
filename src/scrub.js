// webOS owns the byte-range requests. Keep remote repeats off the network
// and move the native video only when the viewer has picked a destination.
export function scrubber(video, { paint, resetClock, warn, canCorrect }) {
  let jump = null,
    timer;
  function cancel() {
    clearTimeout(timer);
    jump = null;
  }
  function finish(message) {
    cancel();
    resetClock();
    paint();
    if (message) warn(message);
  }
  const unavailable =
    "This source couldn't seek there. Try another stream in Quality.";
  function commit() {
    if (!jump || document.hidden) return cancel();
    clearTimeout(timer);
    jump.sent = performance.now();
    jump.landed = null;
    try {
      video.currentTime = jump.target;
      resetClock();
      paint();
    } catch {
      finish(unavailable);
    }
  }
  function preview(target, key) {
    clearTimeout(timer);
    jump = { target, key, sent: null };
    paint();
    // Remotes can omit keyup. Allow time for the first key repeat.
    timer = setTimeout(commit, key ? 850 : 340);
  }
  function release(key) {
    if (jump?.sent === null && key === jump.key) {
      clearTimeout(timer);
      timer = setTimeout(commit, 300);
    }
  }
  // Some TVs fire seeked, then resume at the old timestamp. Keep checking
  // decoded playback through the first second, including when paused.
  function check() {
    if (
      !jump ||
      jump.sent === null ||
      video.seeking ||
      video.readyState < 2 ||
      video.error ||
      document.hidden
    )
      return;
    const now = performance.now();
    const distance = Math.abs(video.currentTime - jump.target);
    const elapsed = jump.landed ? (now - jump.landed.time) / 1000 : 0;
    const played = jump.landed ? video.currentTime - jump.landed.position : 0;
    // At 2x, elapsed playback can take the picture several seconds past a
    // successful jump. A frozen target timestamp alone is not progress.
    if (
      distance <= 3 ||
      (jump.landed && played > 0 && played <= elapsed * video.playbackRate + 1)
    ) {
      if (!jump.landed)
        jump.landed = { time: now, position: video.currentTime };
      if (elapsed >= 1 && (video.paused || played > 0.02)) finish();
      return;
    }
    if (now - jump.sent < 1800) return;
    // One correction on this same element, only if the TV reports that this
    // position is seekable. Never reload the URL or search for more links.
    const ranges = video.seekable;
    if (!jump.corrected && canCorrect()) {
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= jump.target && jump.target <= ranges.end(i)) {
          jump.corrected = true;
          commit();
          return;
        }
      }
    }
    finish(unavailable);
  }
  return {
    preview,
    release,
    check,
    cancel,
    get pending() {
      return !!jump;
    },
    get target() {
      return jump?.target;
    },
    get moving() {
      return jump != null && jump.sent !== null;
    },
  };
}
