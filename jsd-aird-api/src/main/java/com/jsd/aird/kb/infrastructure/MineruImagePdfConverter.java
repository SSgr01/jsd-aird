package com.jsd.aird.kb.infrastructure;

import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.imageio.ImageIO;
import javax.imageio.plugins.tiff.BaselineTIFFTagSet;
import javax.imageio.plugins.tiff.TIFFDirectory;
import javax.imageio.stream.FileCacheImageInputStream;
import javax.imageio.stream.ImageInputStream;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;

/** Converts raster images to PDF, preserving every page of a TIFF source. */
public final class MineruImagePdfConverter {
    private MineruImagePdfConverter() { }

    public static byte[] convert(byte[] source) throws IOException {
        var pdf = Files.createTempFile("mineru-image-", ".pdf");
        try {
            convert(new ByteArrayInputStream(source), pdf);
            return Files.readAllBytes(pdf);
        } finally {
            Files.deleteIfExists(pdf);
        }
    }

    record Conversion(int sourcePageCount, int pdfPageCount) { }

    static Conversion convert(InputStream source, Path pdf) throws IOException {
        try (var input = new FileCacheImageInputStream(source, null)) {
            var jpegOrientation = jpegOrientation(input);
            input.seek(0);
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw new IOException("无法解码图片格式");
            var reader = readers.next();
            try {
                reader.setInput(input, false, false);
                var format = reader.getFormatName();
                var tiff = "tiff".equalsIgnoreCase(format) || "tif".equalsIgnoreCase(format);
                // Other image formats retain the existing single-frame behaviour.
                var sourcePages = tiff ? tiffPageCount(input) : 1;
                if (tiff && reader.getNumImages(true) != sourcePages) {
                    throw new IOException("TIFF 目录页数与解码器页数不一致，未提交解析");
                }
                if (sourcePages < 1) throw new IOException("图片没有可读取的页面");
                try (var document = new PDDocument(IOUtils.createTempFileOnlyStreamCache())) {
                    for (var index = 0; index < sourcePages; index++) {
                        BufferedImage image = null;
                        BufferedImage oriented = null;
                        try {
                            image = reader.read(index);
                            if (image == null) throw new IOException("无法解码页面");
                            var orientation = jpegOrientation;
                            if (tiff) {
                                var directory = TIFFDirectory.createFromMetadata(reader.getImageMetadata(index));
                                var field = directory.getTIFFField(BaselineTIFFTagSet.TAG_ORIENTATION);
                                orientation = field == null ? 1 : field.getAsInt(0);
                            }
                            oriented = orient(image, orientation);
                            addPage(document, oriented);
                        } catch (IOException | RuntimeException error) {
                            throw new IOException("图片第 " + (index + 1) + "/" + sourcePages
                                    + " 页转换失败，未提交解析", error);
                        } finally {
                            if (oriented != null && oriented != image) oriented.flush();
                            if (image != null) image.flush();
                        }
                    }
                    document.save(pdf.toFile());
                    // Verify the serialized PDF, not just the in-memory page counter.
                    try (var verified = Loader.loadPDF(pdf.toFile())) {
                        var pdfPages = verified.getNumberOfPages();
                        if (pdfPages != sourcePages) throw new IOException("图片转 PDF 页数不一致：原件 "
                                + sourcePages + " 页，PDF " + pdfPages + " 页，未提交解析");
                        return new Conversion(sourcePages, pdfPages);
                    }
                }
            } finally {
                reader.dispose();
            }
        }
    }

    /** Some readers tolerate a broken later IFD by silently reporting only the earlier pages. */
    private static int tiffPageCount(ImageInputStream input) throws IOException {
        var order = input.getByteOrder();
        var position = input.getStreamPosition();
        try {
            input.seek(0);
            var littleEndian = input.readUnsignedShort() == 0x4949;
            input.setByteOrder(littleEndian ? java.nio.ByteOrder.LITTLE_ENDIAN : java.nio.ByteOrder.BIG_ENDIAN);
            var magic = input.readUnsignedShort();
            var bigTiff = magic == 43;
            if (magic != 42 && !bigTiff) throw new IOException("无法核验 TIFF 目录格式");
            if (bigTiff && (input.readUnsignedShort() != 8 || input.readUnsignedShort() != 0)) {
                throw new IOException("无法核验 BigTIFF 目录格式");
            }
            var offset = bigTiff ? input.readLong() : input.readUnsignedInt();
            var visited = new java.util.HashSet<Long>();
            while (offset != 0) {
                if (offset < 0 || !visited.add(offset)) throw new IOException("TIFF 目录偏移无效或存在循环");
                input.seek(offset);
                var entries = bigTiff ? input.readLong() : input.readUnsignedShort();
                if (entries < 0) throw new IOException("TIFF 目录长度无效");
                var next = Math.addExact(input.getStreamPosition(), Math.multiplyExact(entries, bigTiff ? 20 : 12));
                input.seek(next);
                offset = bigTiff ? input.readLong() : input.readUnsignedInt();
            }
            return visited.size();
        } catch (ArithmeticException error) {
            throw new IOException("TIFF 目录长度溢出", error);
        } finally {
            input.setByteOrder(order);
            input.seek(position);
        }
    }

    private static int jpegOrientation(ImageInputStream input) throws IOException {
        if (input.read() != 0xff || input.read() != 0xd8) return 1;
        while (input.read() == 0xff) {
            var type = input.read();
            if (type < 0 || type == 0xda || type == 0xd9) return 1;
            var length = input.readUnsignedShort();
            if (length < 2) return 1;
            var start = input.getStreamPosition();
            if (type == 0xe1 && length >= 16) {
                var segment = new byte[length - 2];
                input.readFully(segment);
                if (segment[0] == 'E' && segment[1] == 'x' && segment[2] == 'i'
                        && segment[3] == 'f' && segment[4] == 0 && segment[5] == 0) {
                    return tiffOrientation(segment, 6, segment.length);
                }
            }
            input.seek(start + length - 2);
        }
        return 1;
    }

    private static void addPage(PDDocument document, BufferedImage image) throws IOException {
        var scale = Math.min(72f / 150f,
                14400f / Math.max(image.getWidth(), image.getHeight()));
        var width = image.getWidth() * scale;
        var height = image.getHeight() * scale;
        var page = new PDPage(new PDRectangle(width, height));
        document.addPage(page);
        var pdfImage = LosslessFactory.createFromImage(document, image);
        try (var content = new PDPageContentStream(document, page)) {
            content.drawImage(pdfImage, 0, 0, width, height);
        }
    }

    static BufferedImage orient(BufferedImage source, int orientation) {
        if (orientation < 2 || orientation > 8) return source;
        var width = source.getWidth();
        var height = source.getHeight();
        var swap = orientation >= 5;
        var target = new BufferedImage(swap ? height : width, swap ? width : height,
                BufferedImage.TYPE_INT_RGB);
        var transform = switch (orientation) {
            case 2 -> new AffineTransform(-1, 0, 0, 1, width, 0);
            case 3 -> new AffineTransform(-1, 0, 0, -1, width, height);
            case 4 -> new AffineTransform(1, 0, 0, -1, 0, height);
            case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
            case 6 -> new AffineTransform(0, 1, -1, 0, height, 0);
            case 7 -> new AffineTransform(0, -1, -1, 0, height, width);
            default -> new AffineTransform(0, -1, 1, 0, 0, width);
        };
        var graphics = target.createGraphics();
        try {
            graphics.drawImage(source, transform, null);
        } finally {
            graphics.dispose();
        }
        return target;
    }

    /** Reads JPEG APP1/Exif orientation without changing other image formats. */
    static int exifOrientation(byte[] bytes) {
        if (bytes.length < 4 || unsigned(bytes, 0) != 0xff || unsigned(bytes, 1) != 0xd8) return 1;
        for (var marker = 2; marker + 4 <= bytes.length;) {
            if (unsigned(bytes, marker) != 0xff) return 1;
            var type = unsigned(bytes, marker + 1);
            if (type == 0xda || type == 0xd9) return 1;
            var length = bigShort(bytes, marker + 2);
            if (length < 2 || marker + 2 + length > bytes.length) return 1;
            var start = marker + 4;
            if (type == 0xe1 && length >= 16
                    && bytes[start] == 'E' && bytes[start + 1] == 'x'
                    && bytes[start + 2] == 'i' && bytes[start + 3] == 'f'
                    && bytes[start + 4] == 0 && bytes[start + 5] == 0) {
                return tiffOrientation(bytes, start + 6, marker + 2 + length);
            }
            marker += 2 + length;
        }
        return 1;
    }

    private static int tiffOrientation(byte[] bytes, int start, int end) {
        if (start + 8 > end) return 1;
        var little = bytes[start] == 'I' && bytes[start + 1] == 'I';
        if (!little && !(bytes[start] == 'M' && bytes[start + 1] == 'M')) return 1;
        if (shortAt(bytes, start + 2, little) != 42) return 1;
        var offset = intAt(bytes, start + 4, little);
        if (offset < 8 || offset > end - start - 2) return 1;
        var ifd = start + offset;
        var count = shortAt(bytes, ifd, little);
        if (count > (end - ifd - 2) / 12) return 1;
        for (var index = 0; index < count; index++) {
            var entry = ifd + 2 + index * 12;
            if (shortAt(bytes, entry, little) == 0x0112
                    && shortAt(bytes, entry + 2, little) == 3
                    && intAt(bytes, entry + 4, little) == 1) {
                var value = shortAt(bytes, entry + 8, little);
                return value >= 1 && value <= 8 ? value : 1;
            }
        }
        return 1;
    }

    private static int unsigned(byte[] bytes, int at) { return bytes[at] & 0xff; }
    private static int bigShort(byte[] bytes, int at) {
        return (unsigned(bytes, at) << 8) | unsigned(bytes, at + 1);
    }
    private static int shortAt(byte[] bytes, int at, boolean little) {
        return little ? unsigned(bytes, at) | (unsigned(bytes, at + 1) << 8) : bigShort(bytes, at);
    }
    private static int intAt(byte[] bytes, int at, boolean little) {
        return little ? shortAt(bytes, at, true) | (shortAt(bytes, at + 2, true) << 16)
                : (shortAt(bytes, at, false) << 16) | shortAt(bytes, at + 2, false);
    }
}
