import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

const localCache = new Map<string, string>();

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const title = searchParams.get("title");
  const author = searchParams.get("author");

  if (!title || !author) {
    return NextResponse.json({ error: "Missing title or author" }, { status: 400 });
  }

  const cacheKey = `${title.toLowerCase()}|${author.toLowerCase()}`;
  if (localCache.has(cacheKey)) {
    return NextResponse.json({ cover_image_url: localCache.get(cacheKey) });
  }

  try {
    // 1. Check database first
    const book = await prisma.books.findFirst({
      where: {
        name: { equals: title, mode: "insensitive" },
        author: { equals: author, mode: "insensitive" },
      },
      select: {
        id: true,
        cover_image_url: true,
      },
    });

    if (book?.cover_image_url) {
      localCache.set(cacheKey, book.cover_image_url);
      return NextResponse.json({ cover_image_url: book.cover_image_url });
    }

    // 2. Fetch from iTunes Search API
    const iTunesQuery = encodeURIComponent(`${title} ${author}`);
    try {
      const iTunesRes = await fetch(
        `https://itunes.apple.com/search?term=${iTunesQuery}&entity=ebook&limit=1`
      );
      if (iTunesRes.ok) {
        const data = await iTunesRes.json();
        const result = data.results?.[0];
        const coverUrl = result?.artworkUrl100;
        if (coverUrl) {
          // Replace 100x100bb size suffix with 500x500bb to get a high-quality cover image
          const secureCoverUrl = coverUrl
            .replace("100x100bb", "500x500bb")
            .replace(/^http:/, "https:");

          if (book?.id) {
            await prisma.books.update({
              where: { id: book.id },
              data: { cover_image_url: secureCoverUrl },
            });
          }

          localCache.set(cacheKey, secureCoverUrl);
          return NextResponse.json({ cover_image_url: secureCoverUrl });
        }
      }
    } catch (err: any) {
      console.error("iTunes fetch failed, trying Google Books:", err.message);
    }

    // 3. Fetch from Google Books API
    const googleQuery = encodeURIComponent(`intitle:"${title}" inauthor:"${author}"`);
    const res = await fetch(
      `https://www.googleapis.com/books/v1/volumes?q=${googleQuery}&maxResults=1`
    );

    if (res.ok) {
      const data = await res.json();
      const volumeInfo = data.items?.[0]?.volumeInfo;
      const coverUrl = volumeInfo?.imageLinks?.thumbnail || volumeInfo?.imageLinks?.smallThumbnail;

      if (coverUrl) {
        const secureCoverUrl = coverUrl.replace(/^http:/, "https:");

        if (book?.id) {
          await prisma.books.update({
            where: { id: book.id },
            data: { cover_image_url: secureCoverUrl },
          });
        }

        localCache.set(cacheKey, secureCoverUrl);
        return NextResponse.json({ cover_image_url: secureCoverUrl });
      }
    }

    // 4. Fetch from Open Library
    try {
      const olRes = await fetch(
        `https://openlibrary.org/search.json?title=${encodeURIComponent(title)}&author=${encodeURIComponent(author)}&limit=5`
      );
      if (olRes.ok) {
        const olData = await olRes.json();
        const docWithCover = olData.docs?.find((d: any) => d.cover_i);
        const coverId = docWithCover?.cover_i;
        if (coverId) {
          const secureCoverUrl = `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`;

          if (book?.id) {
            await prisma.books.update({
              where: { id: book.id },
              data: { cover_image_url: secureCoverUrl },
            });
          }

          localCache.set(cacheKey, secureCoverUrl);
          return NextResponse.json({ cover_image_url: secureCoverUrl });
        }
      }
    } catch (err: any) {
      console.error("Open Library fallback failed:", err.message);
    }

    return NextResponse.json({ cover_image_url: null });
  } catch (err: any) {
    console.error("Cover resolver failed:", err.message);
    return NextResponse.json({ cover_image_url: null });
  }
}
