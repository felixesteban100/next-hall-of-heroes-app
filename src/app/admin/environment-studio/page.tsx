import type {Metadata} from "next";
import {connection} from "next/server";
import {db} from "@/db/mongodb";
import {EnvironmentStudioClient,type Environment} from "./EnvironmentStudioClient";
export const metadata:Metadata={title:"Environment Studio",robots:{index:false,follow:false}};
export default async function Page(){await connection();const environments=await db.collection<Environment>("battlefieldEnvironments").find({}, {projection:{_id:0}}).sort({updatedAt:-1}).limit(100).toArray();return <EnvironmentStudioClient initial={environments}/>}