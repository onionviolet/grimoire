import { Euler, Matrix4, Vector3 } from 'three';

export type Adjustment = { x:number; y:number; z:number; angle:number; size:number };
export const neutral:Adjustment = {x:0,y:0,z:0,angle:0,size:100};

export function pieceMatrix(center: Vector3, edit: Adjustment) {
    const s=edit.size/100;
    return new Matrix4().makeTranslation(center.x+edit.x/100,center.y+edit.y/100,center.z+edit.z/100)
        .multiply(new Matrix4().makeRotationFromEuler(new Euler(0,0,edit.angle*Math.PI/180)))
        .scale(new Vector3(s,s,s)).multiply(new Matrix4().makeTranslation(-center.x,-center.y,-center.z));
}
