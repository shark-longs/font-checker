param([Parameter(Mandatory=$true)][string]$ImagePath,[Parameter(Mandatory=$true)][string]$TextBase64)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
public class EnglishFontHit {
  public string family, style;
  public double score;
}
public class EnglishFontResult {
  public List<EnglishFontHit> candidates=new List<EnglishFontHit>();
  public int installedFamilies, testedFaces, testedRenderings;
}
public class EnglishFontMatcher {
  const int W=256,H=64;
  class Shape {public float[] mask;public double aspect;}
  static Shape Features(Bitmap source) {
    using(var flat=new Bitmap(source.Width,source.Height,PixelFormat.Format24bppRgb)) {
      using(var g=Graphics.FromImage(flat)){g.Clear(Color.White);g.DrawImageUnscaled(source,0,0);}
      var data=flat.LockBits(new Rectangle(0,0,flat.Width,flat.Height),ImageLockMode.ReadOnly,PixelFormat.Format24bppRgb);
      byte[] raw=new byte[data.Stride*flat.Height];Marshal.Copy(data.Scan0,raw,0,raw.Length);flat.UnlockBits(data);
      int sw=flat.Width,sh=flat.Height;byte[] gray=new byte[sw*sh];int[] hist=new int[256];
      for(int y=0;y<sh;y++)for(int x=0;x<sw;x++){int i=y*data.Stride+x*3;byte v=(byte)((raw[i]*29+raw[i+1]*150+raw[i+2]*77)>>8);gray[y*sw+x]=v;hist[v]++;}
      double total=sw*sh,sum=0,sumB=0,best=-1;int countB=0,threshold=127;
      for(int i=0;i<256;i++)sum+=i*(double)hist[i];
      for(int i=0;i<256;i++){countB+=hist[i];if(countB==0)continue;double countF=total-countB;if(countF==0)break;sumB+=i*(double)hist[i];double diff=sumB/countB-(sum-sumB)/countF;double variance=countB*countF*diff*diff;if(variance>best){best=variance;threshold=i;}}
      if(best<0)throw new InvalidOperationException("No text contrast detected.");
      int borderDark=0,borderCount=0;
      for(int y=0;y<sh;y++)for(int x=0;x<sw;x++)if(x<2||y<2||x>=sw-2||y>=sh-2){borderCount++;if(gray[y*sw+x]<=threshold)borderDark++;}
      bool lightInk=borderDark>borderCount/2;float[] ink=new float[gray.Length];int left=sw,top=sh,right=-1,bottom=-1,count=0;
      for(int y=0;y<sh;y++)for(int x=0;x<sw;x++){bool on=lightInk?gray[y*sw+x]>threshold:gray[y*sw+x]<=threshold;if(on){ink[y*sw+x]=1;left=Math.Min(left,x);top=Math.Min(top,y);right=Math.Max(right,x);bottom=Math.Max(bottom,y);count++;}}
      if(count<12||right-left<5||bottom-top<5)throw new InvalidOperationException("Text region is too small.");
      int width=right-left+1,height=bottom-top+1;float[] mask=new float[W*H];
      for(int y=0;y<H;y++)for(int x=0;x<W;x++){
        double fx=left+(x+.5)*width/W-.5,fy=top+(y+.5)*height/H-.5;
        int x0=Math.Max(left,Math.Min(right,(int)Math.Floor(fx))),y0=Math.Max(top,Math.Min(bottom,(int)Math.Floor(fy)));
        int x1=Math.Min(right,x0+1),y1=Math.Min(bottom,y0+1);float ax=(float)Math.Max(0,Math.Min(1,fx-x0)),ay=(float)Math.Max(0,Math.Min(1,fy-y0));
        mask[y*W+x]=(ink[y0*sw+x0]*(1-ax)+ink[y0*sw+x1]*ax)*(1-ay)+(ink[y1*sw+x0]*(1-ax)+ink[y1*sw+x1]*ax)*ay;
      }
      return new Shape{mask=mask,aspect=(double)width/height};
    }
  }
  static double Similarity(Shape a,Shape b){
    double best=0;
    for(int dy=-1;dy<=1;dy++)for(int dx=-1;dx<=1;dx++){
      double intersection=0,total=0;
      for(int y=0;y<H;y++)for(int x=0;x<W;x++){int xx=x+dx,yy=y+dy;double p=a.mask[y*W+x],q=(xx>=0&&xx<W&&yy>=0&&yy<H)?b.mask[yy*W+xx]:0;intersection+=Math.Min(p,q);total+=p+q;}
      if(total>0)best=Math.Max(best,2*intersection/total);
    }
    return .9*best+.1*Math.Exp(-Math.Abs(Math.Log(a.aspect/b.aspect)));
  }
  static Bitmap Render(string text,FontFamily family,FontStyle style,int pixels){
    using(var font=new Font(family,pixels,style,GraphicsUnit.Pixel))
    using(var probe=new Bitmap(1,1))using(var g=Graphics.FromImage(probe)){
      SizeF size=g.MeasureString(text,font,PointF.Empty,StringFormat.GenericTypographic);
      var image=new Bitmap((int)Math.Ceiling(size.Width)+32,120,PixelFormat.Format24bppRgb);
      using(var draw=Graphics.FromImage(image)){draw.Clear(Color.White);draw.TextRenderingHint=TextRenderingHint.AntiAliasGridFit;draw.DrawString(text,font,Brushes.Black,new PointF(12,12),StringFormat.GenericTypographic);}
      return image;
    }
  }
  public static EnglishFontResult Match(string file,string text){
    var result=new EnglishFontResult();
    using(var source=new Bitmap(file))using(var fonts=new InstalledFontCollection()){
      Shape query;try{query=Features(source);}catch(InvalidOperationException e){throw new InvalidOperationException("Screenshot: "+e.Message);}result.installedFamilies=fonts.Families.Length;
      foreach(var family in fonts.Families)foreach(FontStyle style in new[]{FontStyle.Regular,FontStyle.Bold,FontStyle.Italic,FontStyle.Bold|FontStyle.Italic}){
        if(!family.IsStyleAvailable(style))continue;
        try{double score=0;foreach(int pixels in new[]{32,40,52,64})using(var image=Render(text,family,style,pixels)){score=Math.Max(score,Similarity(query,Features(image)));result.testedRenderings++;}result.testedFaces++;result.candidates.Add(new EnglishFontHit{family=family.Name,style=style.ToString().Replace(", "," "),score=score});}
        catch(ArgumentException){}catch(ExternalException){}catch(InvalidOperationException){break;}
      }
    }
    result.candidates.Sort((a,b)=>b.score.CompareTo(a.score));
    if(result.candidates.Count>10)result.candidates=result.candidates.GetRange(0,10);
    return result;
  }
}
'@
$text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextBase64))
[EnglishFontMatcher]::Match($ImagePath,$text) | ConvertTo-Json -Compress -Depth 5
