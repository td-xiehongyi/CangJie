import ts from 'typescript';
import {containsSecret} from '../discovery/index.js';

// Bundlers commonly emit an Authorization header whose only interpolation
// is a runtime variable. It contains no static credential. Only exempt this
// exact syntax in JavaScript, leaving every other byte and key check intact.
export function sensitiveScript(text:string){
  if(!containsSecret(text))return false;
  if(!/authorization/i.test(text))return true;
  const source=ts.createSourceFile('asset.js',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const spans:[number,number][]=[];
  function visit(node:ts.Node):void{
    if(ts.isPropertyAssignment(node)&&
        (ts.isIdentifier(node.name)||ts.isStringLiteral(node.name))&&node.name.text.toLowerCase()==='authorization'){
      const value=node.initializer;
      if(ts.isTemplateExpression(value)&&value.head.text==='Bearer '&&value.templateSpans.length===1){
        const slot=value.templateSpans[0]!;
        if(ts.isIdentifier(slot.expression)&&slot.literal.text===''&&
          /^`Bearer \$\{[a-zA-Z_$][\w$]*\}`$/.test(value.getText(source)))spans.push([value.getStart(source),value.end]);
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(source);
  if(!spans.length)return true;
  let start=0;
  const parts:string[]=[];
  for(const [a,b] of spans){parts.push(text.slice(start,a),'null');start=b;}
  parts.push(text.slice(start));
  return containsSecret(parts.join(''));
}
