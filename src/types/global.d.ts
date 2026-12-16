import type { LabInventoryApi } from '../../electron/preload';

declare global {
  interface Window {
    labApi: LabInventoryApi;
  }
}

export {};
