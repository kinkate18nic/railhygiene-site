import {ApiError} from './domain.mjs';
const privateKeys = new Set(['pnr','userid','ownerid','documentid','document_id','payload','authorization','token','email','tweettext','tweeturl']);
export function assertPublic(value,depth = 0) {
  if (depth > 20) throw new ApiError(400,'invalid_public_depth');
  if (value && typeof value === 'object') for (const [key,child] of Object.entries(value)) {
    if (privateKeys.has(key.toLowerCase())) throw new ApiError(400,'private_data_in_export');
    assertPublic(child,depth+1);
  }
}
