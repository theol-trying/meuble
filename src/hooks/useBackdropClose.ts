import { useRef, type MouseEvent } from 'react';

/**
 * Ferme une fenêtre au clic sur le fond, seulement si le bouton a été enfoncé sur le fond : sélectionner du
 * texte dans un champ et relâcher à côté de la fenêtre ne la ferme pas.
 */
export function useBackdropClose(onClose: () => void) {
  const pressedBackdrop = useRef(false);
  return {
    onMouseDown: (e: MouseEvent) => {
      pressedBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      if (e.target === e.currentTarget && pressedBackdrop.current) onClose();
      pressedBackdrop.current = false;
    },
  };
}
