type Handlers = {
  pickFolder: () => void;
  pickZip: () => void;
  openDemo: () => void;
};

let handlers: Handlers | null = null;

export function registerImportHandlers(next: Handlers) {
  handlers = next;
  return () => {
    if (handlers === next) handlers = null;
  };
}

export function pickFolder() {
  handlers?.pickFolder();
}

export function pickZip() {
  handlers?.pickZip();
}

/** The sample project. Asks first when another project is open. */
export function openDemo() {
  handlers?.openDemo();
}
