import {pipeRequest} from './sw-ai/pipeBridge.js';
import {writeFileSync} from 'node:fs';
const documentPath='C:\\工作\\流水线全部打包\\流水线全部打包\\右滚筒支撑架1050.SLDPRT';
const r:any=await pipeRequest({action:'export_feudal3d_exact_part',documentPath,destinationPath:`C:/code/code/_tmp_sw_test/sheet-probe/right-tree-${Date.now()}.step`});
writeFileSync('../_tmp_sw_test/sheet-probe/right-feature-tree.json',JSON.stringify(r,null,2));
console.log(r.success,r.message,JSON.stringify(r.data?.sourceFeatures));
