/** Every topic owns a hue. These turn it into the pastel used across the app. */
export const pastel = (hue: number) => `oklch(0.86 0.085 ${hue.toFixed(1)})`;
export const pastelInk = (hue: number) => `oklch(0.27 0.045 ${hue.toFixed(1)})`;
