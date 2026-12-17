import { useEffect, useState } from "react";

/**
 * The height of what is on screen: less than the window's on a phone while its keyboard is up,
 * so a box placed by it stays above the keyboard. Follows the keyboard opening and closing.
 */
export function useViewportHeight(): number {
  const read = () => window.visualViewport?.height ?? window.innerHeight;
  const [height, setHeight] = useState(read);
  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => setHeight(read());
    viewport?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return height;
}
