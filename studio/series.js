// Each collection supplies dial data and optional glyphs, static artwork and
// matching palette rules. Both editor and ZIP renderer load the same set.
window.DialSeries=(()=>{
  const modules={
    nike:[window.NikeHands,window.NikeNumerals,window.NikeHybrid],
    pixel:[window.PixelBold,window.PixelFaces,window.PixelHands],
    nothing:[window.NothingFaces,window.NothingBlocks,window.NothingHands]
  };
  const sets=Object.values(modules).flat().filter(Boolean);
  const merge=key=>Object.assign({},...sets.map(set=>set[key]));
  const items=series=>modules[series].flatMap(set=>set?.dials||[]);
  return {sets,items,fonts:merge("fonts"),patterns:merge("patterns")};
})();
