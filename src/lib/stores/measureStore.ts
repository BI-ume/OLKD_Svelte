import { writable } from 'svelte/store';
import type VectorLayer from 'ol/layer/Vector';
import type VectorSource from 'ol/source/Vector';

/** Whether a measure tool is currently active */
export const measureActive = writable(false);

/** The layer with the current measurement */
export const measureLayer = writable<VectorLayer<VectorSource> | null>(null);
