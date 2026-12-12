const {app,BrowserWindow} = require('electron');
const path = require('node:path');

function createWindow(){
  const window = new BrowserWindow({
    width:1280,
    height:820,
    minWidth:900,
    minHeight:600,
    title:'OpenPOS Desktop',
    icon:path.join(__dirname,'..','icon.png'),
    webPreferences:{
      contextIsolation:true,
      nodeIntegration:false,
      sandbox:true
    }
  });
  window.loadFile(path.join(__dirname,'..','index.html'));
}

app.whenReady().then(()=>{
  createWindow();
  app.on('activate',()=>{ if(BrowserWindow.getAllWindows().length===0) createWindow(); });
});

app.on('window-all-closed',()=>{ if(process.platform!=='darwin') app.quit(); });
