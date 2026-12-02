'use strict';

const pngCrcTable=Uint32Array.from({length:256},(_,byte)=>{
  let crc=byte;
  for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  return crc;
});

function pngChunk(type,data=new Uint8Array(0)){
  const chunk=new Uint8Array(data.length+12);
  const view=new DataView(chunk.buffer);
  view.setUint32(0,data.length);
  for(let i=0;i<4;i++)chunk[4+i]=type.charCodeAt(i);
  chunk.set(data,8);
  let crc=0xffffffff;
  for(let i=4;i<chunk.length-4;i++)crc=(crc>>>8)^pngCrcTable[(crc^chunk[i])&255];
  view.setUint32(chunk.length-4,crc^0xffffffff);
  return chunk;
}

async function encodeCanvasPng(width,height,drawStrip){
  const streaming=typeof CompressionStream==='function';
  const stripHeight=streaming?Math.min(256,height):height;
  const overlap=streaming?96:0;
  const canvas=document.createElement('canvas');
  canvas.width=width;
  canvas.height=Math.min(stripHeight+2*overlap,height);
  try{
    const ctx=canvas.getContext('2d',{willReadFrequently:streaming});
    if(!ctx)throw new Error('The browser could not create a canvas for the PNG.');
    if(!streaming){
      drawStrip(ctx,0,height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw new Error('Update your browser to export this quotation at full resolution.');
      return blob;
    }

    const header=new Uint8Array(13);
    const dimensions=new DataView(header.buffer);
    dimensions.setUint32(0,width);
    dimensions.setUint32(4,height);
    header[8]=8;
    header[9]=6; // 8-bit RGBA samples
    const parts=[
      Uint8Array.of(137,80,78,71,13,10,26,10),
      pngChunk('IHDR',header),
      pngChunk('sRGB',Uint8Array.of(0))
    ];
    let top=0;
    const stride=width*4;
    const scanlines=new ReadableStream({
      async pull(controller){
        if(top===height){controller.close();return}
        // Yield between strips so the export does not block the page.
        await new Promise(resolve=>setTimeout(resolve,0));
        const rows=Math.min(stripHeight,height-top);
        // Paint past the saved rows so antialiasing at canvas edges cannot leave seams.
        const paintTop=Math.max(0,top-overlap);
        const paintBottom=Math.min(height,top+rows+overlap);
        drawStrip(ctx,paintTop,paintBottom-paintTop);
        const pixels=ctx.getImageData(0,top-paintTop,width,rows).data;
        const filtered=new Uint8Array(rows*(stride+1));
        // The first byte of each scanline is PNG's None filter (0).
        for(let row=0;row<rows;row++){
          filtered.set(pixels.subarray(row*stride,(row+1)*stride),row*(stride+1)+1);
        }
        top+=rows;
        controller.enqueue(filtered);
      }
    });
    // All IDAT chunks carry consecutive bytes from one zlib stream.
    const compressed=scanlines.pipeThrough(new CompressionStream('deflate')).getReader();
    for(;;){
      const {done,value}=await compressed.read();
      if(done)break;
      parts.push(pngChunk('IDAT',value));
    }
    parts.push(pngChunk('IEND'));
    return new Blob(parts,{type:'image/png'});
  }finally{
    canvas.width=canvas.height=0;
  }
}
