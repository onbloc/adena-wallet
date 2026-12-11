import { StorageModelDataV029 } from '../v029/storage-model-v029';

// v030 does not change the storage shape; it only repoints the onyx-1 RPC.
export type StorageModelDataV030 = StorageModelDataV029;

export type StorageModelV030 = {
  version: 30;
  data: StorageModelDataV030;
};
