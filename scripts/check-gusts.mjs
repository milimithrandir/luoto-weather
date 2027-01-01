// Check the method, training inputs and predictions that preceded collection
// of the verification gust observations.
import { archive } from './evidence.mjs'
const { seal } = archive('artifacts/evaluation/gusts')
seal('fixed.sha256', '9abbfac714221de8475ceb3da3e1c1546209c5b49ffd7119de0ce694ebae831f', undefined, '.')
seal('methods.sha256', '6775284501b522b8ade02d774d0fdc6dcf44c252f7da1ca8751e4d44240bfbd4', undefined, '.')
seal('predictions.sha256', '6edc2a5817d784fbb036cdfb032393ff30e2410cc9de92f955b59cd2d56e20d0', undefined, '.')
console.log('Verified the Helsinki gust protocol, code, training inputs and forecast files.')
