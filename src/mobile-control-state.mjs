// One action stays pressed until the last pointer holding it has been released.
export function createControlState(emit){
 const pointers=new Map(),counts=new Map();
 function move(id,action){
  const previous=pointers.get(id);if(previous===action)return;
  if(previous){const count=counts.get(previous)-1;if(count===0){counts.delete(previous);emit(previous,false)}else counts.set(previous,count);pointers.delete(id)}
  if(action){pointers.set(id,action);const count=counts.get(action)||0;counts.set(action,count+1);if(count===0)emit(action,true)}
 }
 return {move,release:id=>move(id,null),releaseAll(){for(const id of [...pointers.keys()])move(id,null)}};
}
