// Stand-in for the Claude API: scripted answers in the real streaming format.
import http from 'node:http';

export const seen = [];
const sse=(res,e,d)=>res.write(`event: ${e}\ndata: ${JSON.stringify({type:e,...d})}\n\n`);
const mail=(name,subject,headline)=>({name,subject,preheader:'A short line that adds something',headline,greeting:'Hi {firstname|there},',blocks:[{type:'paragraph',text:'Thanks for asking about a roadmap. **One call** is enough to start.'},{type:'button',text:'Book a call',url:'https://www.arinox.ai/contact'}],signature:'Anuvesh\nArinox'});
export const mockAi = http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;const r=JSON.parse(b);
 const m=r.messages;let i=m.length-1;while(i>=0&&!(m[i].role==='user'&&m[i].content.some(c=>c.type==='text')))i--;
 const ask=m[i].content.at(-1).text;const round=(m.length-1-i)/2;
 const results=m.slice(i).flatMap(x=>x.role==='user'?x.content.filter(c=>c.type==='tool_result'):[]);
 const val=n=>{try{return JSON.parse(results[n].content)}catch{return results[n]?.content}};
 seen.push(({ask:ask.slice(0,40),round,notes:m[i].content.slice(0,-1).map(c=>c.text),results:results.map(x=>(x.is_error?'ERR ':'')+x.content.slice(0,160)),beta:req.headers['anthropic-beta'],key:!!req.headers['x-api-key'],model:r.model,tools:r.tools.length}));
 let text='',tools=[];
 if(/sequence/.test(ask)){ if(round===0){text='I’ll write the emails first.';tools=[['save_email',mail('Welcome','Your AI roadmap, {firstname|there}','One call starts it.')],['save_email',mail('Day 5','What each review asks','Three questions.')],['save_email',mail('Day 7 opened','Your next step','Ready when you are.')],['save_email',mail('Day 7 reminder','Did you see this?','A quick reminder.')],['save_email',mail('Day 10','Last note from me','Closing the loop.')],['create_list',{name:'Roadmap requests'}]]}
  else if(round===1){const e=[0,1,2,3,4].map(n=>val(n).email_id);tools=[['create_sequence',{name:'Roadmap follow-up',list_id:val(5).id,steps:[{day:0,email_id:e[0],when:'everyone'},{day:5,time:'10:00',email_id:e[1],when:'everyone'},{day:7,email_id:e[2],when:'if_opened'},{day:7,email_id:e[3],when:'if_not_opened'},{day:10,time:'10:00',email_id:e[4],when:'everyone'}]}]]}
  else text='Your follow-up is ready and paused:\n- five emails over 10 days\n- a reminder for people who don’t open\n\nAdd people, then ask me to **start** it.'}
 else if(/add people/.test(ask)){ if(round===0)tools=[['get_overview',{}]]; else if(round===1)tools=[['request_add_contacts',{list_id:val(0).lists.find(l=>l.name==='Roadmap requests').id,contacts:[{email:'asha@example.test',firstname:'Asha'},{email:'ravi@example.test'},{email:'ASHA@example.test'}]}]]; else text='Check the names and approve when they look right.'}
 else if(/start/.test(ask)){ if(round===0)tools=[['get_overview',{}]]; else if(round===1)tools=[['request_start',{sequence_id:val(0).sequences[0].id}]]; else text='It is waiting for your approval.'}
 else if(/test/.test(ask)){ if(round===0)tools=[['get_overview',{}]]; else if(round===1)tools=[['request_test_email',{email_id:val(0).emails.find(e=>e.name==='Welcome').id,to:'me@example.test'}]]; else text='Approve it to send one copy.'}
 else if(/edit/.test(ask)){ if(round===0)tools=[['get_overview',{}]]; else if(round===1)tools=[['save_email',{email_id:val(0).emails.find(e=>e.name==='Welcome').id,...mail('Welcome','Changed subject','Changed')}]]; else text='Waiting for you to confirm.'}
 else if(/bad/.test(ask)){ if(round===0)tools=[['request_test_email',{email_id:1,to:'nope'}],['send_now',{}],['get_email',{email_id:9999}]]; else text='Those did not work.'}
 else text='Hello <img src=x onerror=alert(1)>. How can I help?';
 res.writeHead(200,{'content-type':'text/event-stream'});
 sse(res,'message_start',{message:{id:'msg_1',type:'message',role:'assistant',model:r.model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}});
 let n=0;if(text){sse(res,'content_block_start',{index:n,content_block:{type:'text',text:''}});for(const w of text.match(/\S+\s*|\s+/g))sse(res,'content_block_delta',{index:n,delta:{type:'text_delta',text:w}});sse(res,'content_block_stop',{index:n++})}
 for(const [name,input] of tools){sse(res,'content_block_start',{index:n,content_block:{type:'tool_use',id:`toolu_${Date.now()}_${n}`,name,input:{}}});sse(res,'content_block_delta',{index:n,delta:{type:'input_json_delta',partial_json:JSON.stringify(input)}});sse(res,'content_block_stop',{index:n++})}
 sse(res,'message_delta',{delta:{stop_reason:tools.length?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:5}});sse(res,'message_stop',{});res.end();
});
