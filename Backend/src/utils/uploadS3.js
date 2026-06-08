import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import fs from 'fs';
import dotenv from 'dotenv';

dotenv.config();

/** Blocks crafted region values (path/host injection) before @aws-sdk uses them — see AWS JS SDK v2 region advisory. */
function assertSafeAwsSdkRegion(raw, label = 'AWS_REGION') {
    if (raw == null || typeof raw !== 'string') {
        throw new Error(`Invalid ${label}`);
    }
    const r = raw.trim().toLowerCase();
    if (
        r.length < 3 ||
        r.length > 32 ||
        !/^[a-z][a-z0-9-]*$/.test(r) ||
        r.includes('.') ||
        r.includes('/') ||
        r.includes(':') ||
        r.includes('@')
    ) {
        throw new Error(`${label} must be a valid AWS region identifier`);
    }
    return r;
}

const resolvedAwsRegion = process.env.AWS_REGION
    ? assertSafeAwsSdkRegion(process.env.AWS_REGION)
    : undefined;

const checkS3ENV = (publicRead) => {
    if(publicRead) {
        if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY || !process.env.AWS_REGION || !process.env.AWS_BUCKET_PUBLIC) {
            throw new Error('Missing required AWS environment variables');
        }
    } else {
        if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY || !process.env.AWS_REGION || !process.env.AWS_BUCKET) {
            throw new Error('Missing required AWS environment variables');
        }
    }
}

const s3Client = new S3Client({
    region: resolvedAwsRegion,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
    },
});

export const uploadFileToS3 = async (fileBuffer, key, publicRead = true) => {
    checkS3ENV(publicRead);
    const params = {
        Bucket: publicRead ? process.env.AWS_BUCKET_PUBLIC : process.env.AWS_BUCKET,
        Key: key,
        Body: fileBuffer,
        // ACL: publicRead ? 'public-read' : undefined,
    };

    try {
        const data = await s3Client.send(new PutObjectCommand(params));
        console.log('File uploaded successfully:', data);
        return data;
    } catch (err) {
        console.error('Error uploading file:', err);
        throw err;
    }
};

export const downloadFileFromS3Stream = async (key, downloadPath) => {
    const params = {
        Bucket: process.env.AWS_BUCKET,
        Key: key,
    };

    try {
        const data = await s3Client.send(new GetObjectCommand(params));
        const s3Stream = data.Body;

        const fileStream = fs.createWriteStream(downloadPath);
        s3Stream.pipe(fileStream);

        fileStream.on('close', () => {
            console.log(`File downloaded successfully to ${downloadPath}`);
        });

        fileStream.on('error', (err) => {
            console.error('Error writing file:', err);
        });

        s3Stream.on('error', (err) => {
            console.error('Error downloading file:', err);
        });
    } catch (err) {
        console.error('Error downloading file:', err);
        throw err;
    }
};

export const getS3FileUrl = async (key, expiration = 3600, publicRead = true) => {
    checkS3ENV(publicRead);
    if (publicRead) {
        return 'https://' + process.env.AWS_BUCKET_PUBLIC + '.s3.' + resolvedAwsRegion + '.amazonaws.com/' + key.replace(/\+/g, '%2B');
    } else {
        const params = {
            Bucket: process.env.AWS_BUCKET,
            Key: key,
            expiration: expiration
        };
    
        try {
            const url = await getSignedUrl(s3Client, new GetObjectCommand(params));
            return url;
        } catch (err) {
            console.error('Error generating signed URL:', err);
            throw err;
        }
    }
};

export const deleteFileFromS3 = async (key, publicRead = true) => {
    checkS3ENV(publicRead);
    const params = {
        Bucket: publicRead ? process.env.AWS_BUCKET_PUBLIC : process.env.AWS_BUCKET,
        Key: key,
    };

    try {
        const data = await s3Client.send(new DeleteObjectCommand(params));
        console.log('File deleted successfully:', data);
        return data;
    } catch (err) {
        console.error('Error deleting file:', err);
        throw err;
    }
};

export const getS3File = async (key, publicRead = false) => {
    checkS3ENV(publicRead);
    const params = {
        Bucket: publicRead ? process.env.AWS_BUCKET_PUBLIC : process.env.AWS_BUCKET,
        Key: key,
    };

    try {
        const data = await s3Client.send(new GetObjectCommand(params));
        const chunks = [];
        
        for await (const chunk of data.Body) {
            chunks.push(chunk);
        }
        
        return Buffer.concat(chunks);
    } catch (err) {
        console.error('Error downloading file:', err);
        throw err;
    }
};

export const getContentType = (fileExtension) => {
    const contentTypes = {
        'png': 'image/png',
        'jpg': 'image/jpeg',
        'jpeg': 'image/jpeg',
        'gif': 'image/gif',
        'svg': 'image/svg+xml',
        'webp': 'image/webp',
        'bmp': 'image/bmp',
        'ico': 'image/x-icon'
    };
    
    return contentTypes[fileExtension] || 'application/octet-stream';
};