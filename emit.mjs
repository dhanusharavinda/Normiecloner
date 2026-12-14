import {find,html,svg,hastToReact} from 'property-information'
import {format} from 'prettier'
const json=JSON.stringify
export async function emit(p,i,pages,put){
 const base=i?'page-'+(i+1):'index'
 const imports=[],parts=[]
 const routes=new Map(pages.map((q,n)=>[q.url,n?'/page-'+(n+1):'/']))
 const render=(node,split=false)=>{
 if(typeof node==='string')return '{'+json(node)+'}'
 let {tag,attrs,children}=node
 if(!/^[a-z][a-zA-Z0-9-]*$/.test(tag))tag='div'
 if(tag==='p'&&JSON.stringify(children).match(/"tag":"(div|p|section|ul|ol|table|article|h[1-6]|main|header|footer|aside|form|pre|blockquote)"/))tag='div'
 const props=[]
 for(let [key,val] of Object.entries(attrs)){
 if(!/^[a-zA-Z_][\w.-]*$/.test(key)||/^(on|dangerouslysetinnerhtml|children$|key$|ref$|is$|srcdoc|__proto__)/i.test(key))continue
 if(key==='href'&&routes.has(val))val=routes.get(val)
 const info=find(node.svg?svg:html,key)
 let k=/^(aria-|data-)/.test(key)?key:hastToReact[info.property]||info.property
 if(info.boolean)val=true
 if(k==='checked')k='defaultChecked'
 if(k==='value'&&tag==='select')k='defaultValue'
 if(k==='style'&&typeof val==='string')continue
 props.push(k+'={'+json(val)+'}')
 }
 const open='<'+tag+(props.length?' '+props.join(' '):'')
 if(tag==='textarea')return open+' defaultValue={'+json(children.join(''))+'}/>'
 if(!children.length)return open+'/>'
 const content=children.map(child=>{
 if(typeof child==='string')return render(child)
 if(split&&['main','div','article'].includes(child.tag)&&child.children.some(c=>c.tag)&&children.filter(c=>c.tag).length===1)return render(child,true)
 if(!split&&!['header','footer','nav','section','main','article','aside'].includes(child.tag))return render(child)
 const name="Block"+child.tag[0].toUpperCase()+child.tag.slice(1).replace(/[^a-z0-9]/gi,'')+(parts.length+1)
 const part={name};parts.push(part)
 part.code=render(child)
 return '<'+name+'/>'
 }).join('')
 return open+'>'+content+'</'+tag+'>'
 }
 // The interactive route runs the actual scene. A script-free React tree
 // cannot reproduce a canvas hidden inside an otherwise empty web component.
 if(p.sceneOnly){
  const scene='/__capture/scene-'+(i+1)+'-'
  p.body.children.push({tag:'picture',attrs:{},children:[
   {tag:'source',attrs:{media:'(max-width: 706px)',srcset:scene+'390.png'},children:[]},
   {tag:'source',attrs:{media:'(max-width: 1231px)',srcset:scene+'1024.png'},children:[]},
   {tag:'img',attrs:{src:scene+'1440.png',alt:'Still image of '+(p.title||'the captured scene'),
    style:{position:'fixed',inset:0,width:'100%',height:'100%',objectFit:'cover'}},children:[]}
  ]})
 }
 const root=render({...p.body,tag:'div'},true)
 p.sections=parts
 const save=async(file,src)=>put(file,await format(src,{parser:'babel',semi:false,printWidth:105}))
 for(const part of [...parts,{name:'Page',code:root}]){
 const deps=parts.filter(q=>part.code.includes('<'+q.name+'/>')).map(q=>'import '+q.name+' from "'+(part.name==='Page'?'../components/'+base+'/':'./')+q.name+'"').join('\n')
 const page=part.name==='Page'
 const code=page?'<><Head><title>{'+json(p.title)+'}</title></Head>'+root+'</>':part.code
 await save(page?'pages/'+base+'.jsx':'components/'+base+'/'+part.name+'.jsx',(page?'import Head from "next/head"\n':'')+deps+'\nexport default function '+part.name+'(){return ('+code+')}')
 }
 const css=p.styles.map((s,k)=>{if(s.startsWith('@import'))return s;put('public/'+base+k+'.css',s);return '@import url("/'+base+k+'.css");'}).join('\n')
 put('public/'+base+'.css',css)
 if(!i)await save('pages/_document.jsx','import {Html,Head,Main,NextScript} from "next/document"\nexport default function Document({__NEXT_DATA__:data}){const sheet=["/","/snapshot"].includes(data.page)?"index":data.page.slice(1).replace(/^snapshot-/,"page-");return <Html lang={'+json(p.lang||'en')+'} className={'+json(p.htmlClass)+'}><Head>{sheet && <link rel="stylesheet" href={"/"+sheet+".css"}/>}</Head><body><Main/><NextScript/></body></Html>}')
}
