// Shared, bounded insertion order. A higher-priority arrival can replace the
// oldest entry of a lower level. Never reorder a published Firefox snapshot.
(() => {
  "use strict";
  class Inventory extends Map {
    constructor(max,bytes=Infinity) {
      super();
      this.max=max;
      this.capacity=bytes;
      this.clear();
    }
    clear() {
      super.clear();
      this.left=this.capacity;
      this.lanes=Array.from({length:8},()=>new Set());
      this.sizes=new Map();
      this.totals=Array(8).fill(0);
      this.dropped=0;
    }
    delete(key) {
      const meta=this.sizes.get(key);
      if (!meta) return false;
      this.left+=meta.cost;
      this.totals[meta.rank]-=meta.cost;
      this.lanes[meta.rank].delete(key);
      this.sizes.delete(key);
      return super.delete(key);
    }
    room(rank,cost=1) {
      if (this.size<this.max && cost<=this.left) return true;
      for (let level=0;level<rank;level++) if (this.lanes[level].size) return true;
      return false;
    }
    // Only order resolution candidates. Firefox downloads refer to the
    // original item positions and must never be sorted in place.
    prioritizedKeys() {
      return [...this.keys()].sort((a,b)=>this.sizes.get(b).rank-this.sizes.get(a).rank);
    }
    put(key,value,rank,cost=1) {
      const old=this.sizes.get(key);
      if (old) {
        if (old.rank>rank || cost>old.cost+this.left) return false;
        this.left+=old.cost;
        this.totals[old.rank]-=old.cost;
        this.lanes[old.rank].delete(key);
      } else {
        if (cost>this.capacity) {this.dropped++;return false;}
        // Check byte budget before evicting anything for an oversized item.
        if (cost>this.left) {
          let room=this.left;
          for (let level=0;level<rank && room<cost;level++) room+=this.totals[level];
          if (room<cost) {this.dropped++;return false;}
        }
        while (this.size>=this.max || cost>this.left) {
          let level=0;
          while (level<rank && !this.lanes[level].size) level++;
          this.dropped++;
          if (level===rank) return false;
          this.delete(this.lanes[level].values().next().value);
        }
      }
      this.left-=cost;
      this.totals[rank]+=cost;
      this.lanes[rank].add(key);
      this.sizes.set(key,{rank,cost});
      super.set(key,value);
      return true;
    }
  }
  function rank(kind,attachment,stream,active=false) {
    if (active) return 7;
    if (attachment || stream) return 6;
    if (kind==="video" || kind==="audio") return 5;
    if (["document","subtitle","archive"].includes(kind)) return 4;
    if (kind==="other" || kind==="page") return 3;
    if (kind==="image") return 2;
    return 0;
  }
  globalThis.__deLimits={Inventory,rank};
})();
