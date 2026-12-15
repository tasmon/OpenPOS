// The desktop edition is offline-only: there is no cloud API. Shared code checks
// OpenPOSCloud.enabled, so a disabled stub keeps it on the local IndexedDB path.
window.OpenPOSCloud = Object.freeze({ enabled: false });
