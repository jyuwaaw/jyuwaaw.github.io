export function exportOptions(browser) {
  const {userAgent,maxTouchPoints} = browser;
  const wechat = /MicroMessenger/i.test(userAgent);
  const ios = /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints>1);
  let share;
  try {
    share = Boolean(browser.share && browser.canShare?.({
      files:[new File(['png'],'poster.png',{type:'image/png'})],
    }));
  } catch { share = false; }
  let album = null;
  if (ios) album = share ? 'share' : 'press';
  if (wechat) album = 'press';
  return {album,download:!wechat,share};
}

export async function sharePng(browser,file,text) {
  // The OS chooses share targets from the payload. Keep text out of the Photos action.
  const data = {files:[file]};
  if (text) data.text = text;
  try {
    if (!browser.canShare?.(data)) return 'unavailable';
    await browser.share(data);
    return 'shared';
  } catch (error) {
    return error?.name==='AbortError' ? 'cancelled' : 'unavailable';
  }
}
