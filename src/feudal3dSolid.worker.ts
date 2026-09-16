import Module from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { evaluateNativeBody } from "./feudal3dSolidKernel";
import type { NativeBody } from "./feudal3dNative";

const ready=Module({locateFile:()=>wasmUrl}).then(kernel=>{kernel.setup();return kernel;});
self.onmessage=async(event:MessageEvent<{id:number;body:NativeBody}>)=>{
  const {id,body}=event.data;
  try{self.postMessage({id,result:evaluateNativeBody(await ready,body)});}
  catch(error){self.postMessage({id,error:error instanceof Error?error.message:String(error)});}
};
