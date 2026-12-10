import { useEffect, useState } from 'react';

/**
 * Hook léger permettant d'animer à la fois l'entrée ET la sortie (fermeture)
 * d'une modale, d'un tiroir, d'un menu déroulant ou d'une alerte avant son démontage DOM.
 */
export function useAnimatedUnmount(
  isOpen: boolean,
  exitDurationMs = 220
): { shouldRender: boolean; isVisible: boolean } {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isVisible, setIsVisible] = useState(isOpen);

  useEffect(() => {
    let raf1: number | undefined;
    let raf2: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    if (isOpen) {
      setShouldRender(true);
      // Double RAF pour garantir l'état initial avant la transition CSS d'entrée
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setIsVisible(true);
        });
      });
    } else {
      setIsVisible(false);
      timer = setTimeout(() => {
        setShouldRender(false);
      }, exitDurationMs);
    }

    return () => {
      if (raf1 !== undefined) cancelAnimationFrame(raf1);
      if (raf2 !== undefined) cancelAnimationFrame(raf2);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [isOpen, exitDurationMs]);

  return { shouldRender, isVisible };
}
