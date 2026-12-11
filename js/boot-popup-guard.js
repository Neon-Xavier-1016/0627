(() => {
 const root=document.documentElement;
 root.setAttribute('data-boot-wait','');
 const native=HTMLDialogElement.prototype.showModal, queue=new Set();
 function deferUntilWelcomeEnds(){
   if(root.hasAttribute('data-boot-wait') && this.id!=='transmission-guide'){queue.add(this);return;}
   return native.call(this);
 }
 HTMLDialogElement.prototype.showModal=deferUntilWelcomeEnds;
 const timer=setInterval(()=>{
   const welcome=document.getElementById('welcome-animation');
   if(document.readyState==='loading' || (welcome && getComputedStyle(welcome).display!=='none'))return;
   clearInterval(timer);
   root.removeAttribute('data-boot-wait');
   if (HTMLDialogElement.prototype.showModal === deferUntilWelcomeEnds) {
     HTMLDialogElement.prototype.showModal = native;
   }
   for(const dialog of queue)if(dialog.isConnected&&!dialog.open)dialog.showModal();
 },100);
})();