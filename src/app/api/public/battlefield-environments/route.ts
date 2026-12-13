import {NextResponse} from "next/server";
import {db} from "@/db/mongodb";

const normalizedPublished=(field:string)=>({$expr:{$eq:[{$toLower:{$trim:{input:{$ifNull:[`$${field}`,""]}}}},"published"]}});
const publishedFilter={$or:[
  normalizedPublished("status"),
  normalizedPublished("publicationStatus"),
  normalizedPublished("visibility"),
  {published:true},
  {isPublished:true},
]};

// This is public, read-only reference data. Let the Vercel edge cache it so
// repeat visits do not invoke the database-backed function every few seconds.
const cacheHeaders = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
  "Access-Control-Allow-Origin": "*",
};

export async function GET(){
  try{
    const environments=await db.collection("battlefieldEnvironments")
      .find(publishedFilter,{projection:{_id:0,id:1,name:1,slug:1,description:1,category:1,sky:1,weather:1,lighting:1,assets:1,updatedAt:1}})
      .sort({updatedAt:-1}).limit(100).toArray();
    return NextResponse.json({environments},{headers:cacheHeaders});
  }catch{
    return NextResponse.json({error:"Unable to load environments"},{status:500,headers:{"Cache-Control":"no-store","Access-Control-Allow-Origin":"*"}});
  }
}
export async function OPTIONS(){
  return new NextResponse(null,{status:204,headers:{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Content-Type"}});
}
