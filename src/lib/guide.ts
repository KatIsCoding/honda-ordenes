/**
 * Guide geometry shared between the camera overlay and the crop calculation.
 *
 * The overlay frames the whole document (portrait page), with a highlighted
 * pointer box where the «N° Orden» box (label + number) should sit. The full
 * document is saved/uploaded, while only the pointer region is cropped for
 * the vision model.
 */

/** Document page aspect ratio (width / height), roughly Letter/A4. */
export const DOCUMENT_ASPECT = 0.78;

/** Aspect ratio (width / height) of the «N° Orden» box on the reference form. */
export const ORDER_BOX_ASPECT = 3.8;

/** Position of the «N° Orden» pointer box relative to the document frame. */
export const ORDER_BOX_POINTER = {
  centerX: 0.56,
  centerY: 0.105,
  widthFrac: 0.26,
} as const;

const pointerHeightFrac =
  (ORDER_BOX_POINTER.widthFrac * DOCUMENT_ASPECT) / ORDER_BOX_ASPECT;

/** Percent-based CSS coordinates for the pointer box inside the document frame. */
export const ORDER_BOX_POINTER_PERCENT = {
  left: (ORDER_BOX_POINTER.centerX - ORDER_BOX_POINTER.widthFrac / 2) * 100,
  top: (ORDER_BOX_POINTER.centerY - pointerHeightFrac / 2) * 100,
  width: ORDER_BOX_POINTER.widthFrac * 100,
  height: pointerHeightFrac * 100,
} as const;
