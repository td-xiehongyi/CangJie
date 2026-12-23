import {chromium,type Browser,type BrowserContext} from 'playwright-core';

export const launchEdge=()=>chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true,timeout:12000});

// One active request per workbench. Only successful previews for the same
// project and snapshot can reuse a process. A page context is never reused.
export class EdgeSessions {
  private preview?:{key:string;browser:Browser};
  private timer?:NodeJS.Timeout;
  private exits=new Set<Promise<void>>();
  constructor(private readonly launch:()=>Promise<Browser>=launchEdge){}

  // Edge may take seconds to exit after its last page is gone. Bound the
  // number of empty processes in flight and join every exit on host teardown.
  private retire(browser:Browser){
    const exit=browser.close().catch(()=>{}).finally(()=>this.exits.delete(exit));
    this.exits.add(exit);
  }
  private dropPreview(){
    clearTimeout(this.timer);
    if(this.preview)this.retire(this.preview.browser);
    this.preview=undefined;
  }
  async acquire(previewKey?:string){
    clearTimeout(this.timer);
    if(previewKey&&this.preview?.key===previewKey&&this.preview.browser.isConnected())return this.preview.browser;
    this.dropPreview();
    while(this.exits.size>=3)await Promise.race(this.exits);
    const browser=await this.launch();
    if(previewKey)this.preview={key:previewKey,browser};
    return browser;
  }
  async release(browser:Browser,context:BrowserContext|undefined,keepPreview:boolean){
    const reusable=this.preview?.browser===browser;
    try {
      await context?.close();
      if(!context||browser.contexts().length)throw new Error('PAGE_UNAVAILABLE');
    }catch{
      if(reusable)this.preview=undefined;
      await browser.close().catch(()=>{});
      return false;
    }
    if(reusable&&keepPreview){
      this.timer=setTimeout(()=>this.dropPreview(),30000);
      this.timer.unref();
    }else{
      if(reusable)this.preview=undefined;
      this.retire(browser);
    }
    return true;
  }
  async close(){
    this.dropPreview();
    await Promise.all(this.exits);
  }
}
