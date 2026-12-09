import {connection,NextResponse} from "next/server";
import {db} from "@/db/mongodb";

const publishedFilter={$expr:{$eq:[{$toLower:{$trim:{input:{$ifNull:["$status",""]}}}},"published"]}};

export async function GET(){
  await connection();
  try{
    const collection=db.collection("battlefieldEnvironments");
    const [environments,totalRecords,publishedRecords]=await Promise.all([
      collection.find(publishedFilter,{projection:{_id:0,id:1,name:1,slug:1,description:1,category:1,sky:1,weather:1,lighting:1,assets:1,updatedAt:1}}).sort({updatedAt:-1}).limit(100).toArray(),
      collection.countDocuments({}),
      collection.countDocuments(publishedFilter),
    ]);
    return NextResponse.json({environments,totalRecords,publishedRecords},{headers:{"Cache-Control":"no-store, max-age=0","Access-Control-Allow-Origin":"*"}});
  }catch{
    return NextResponse.json({error:"Unable to load environments"},{status:500,headers:{"Access-Control-Allow-Origin":"*"}});
  }
}
export async function OPTIONS(){
  return new NextResponse(null,{status:204,headers:{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Content-Type"}});
}