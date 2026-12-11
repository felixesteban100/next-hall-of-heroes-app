import type { Metadata } from "next";
import { connection } from "next/server";
import { db } from "@/db/mongodb";
import { ObjectLibraryClient, type LibraryObject } from "./ObjectLibraryClient";

export const metadata: Metadata = { title: "Object Library", robots: { index: false, follow: false } };
export const instant = false;

export default async function ObjectLibraryPage() {
    await connection();
    const rows = await db.collection<LibraryObject>("objectLibrary").find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).limit(200).toArray();
    return <ObjectLibraryClient initialObjects={rows} />;
}
