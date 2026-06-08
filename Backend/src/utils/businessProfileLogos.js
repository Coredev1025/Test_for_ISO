import path from 'path';
import { deleteFileFromS3, uploadFileToS3 } from './uploadS3.js';
import { setLogo } from '../services/isoplus.js';

function parseBooleanFlag(value) {
    return value === true || value === 'true';
}

async function replaceStoredLogo({
    files,
    uploadField,
    existingPath,
    workspaceId,
    logoPathSegment,
    updateData,
    updateKey,
}) {
    if (!files[uploadField]) return;

    if (existingPath) {
        await deleteFileFromS3(existingPath, false);
    }

    const storagePath = `logos/${workspaceId}/${logoPathSegment}${path.extname(files[uploadField][0].originalname)}`;
    await uploadFileToS3(files[uploadField][0].buffer, storagePath, false);
    updateData[updateKey] = storagePath;
}

export async function applyBusinessProfileLogoChanges({
    files,
    business,
    workspaceId,
    updateData,
    authorization,
    req,
    body,
}) {
    const { defaultLogoRemoved, squareLogoRemoved, wideLogoRemoved } = body;

    await replaceStoredLogo({
        files,
        uploadField: 'defaultLogo',
        existingPath: business?.defaultLogo,
        workspaceId,
        logoPathSegment: 'default-logo',
        updateData,
        updateKey: 'defaultLogo',
    });

    await replaceStoredLogo({
        files,
        uploadField: 'squareLogo',
        existingPath: business?.squareLogo,
        workspaceId,
        logoPathSegment: 'square-logo',
        updateData,
        updateKey: 'squareLogo',
    });
    if (files['squareLogo']) {
        setLogo(authorization, workspaceId, files['squareLogo'][0], 'form', req);
    }

    await replaceStoredLogo({
        files,
        uploadField: 'wideLogo',
        existingPath: business?.wideLogo,
        workspaceId,
        logoPathSegment: 'wide-logo',
        updateData,
        updateKey: 'wideLogo',
    });
    if (files['wideLogo']) {
        setLogo(authorization, workspaceId, files['wideLogo'][0], 'document', req);
    }

    if (parseBooleanFlag(defaultLogoRemoved) && business?.defaultLogo) {
        await deleteFileFromS3(business.defaultLogo, false);
        updateData.defaultLogo = null;
    }
    if (parseBooleanFlag(squareLogoRemoved) && business?.squareLogo) {
        await deleteFileFromS3(business.squareLogo, false);
        updateData.squareLogo = null;
    }
    if (parseBooleanFlag(wideLogoRemoved) && business?.wideLogo) {
        await deleteFileFromS3(business.wideLogo, false);
        updateData.wideLogo = null;
    }
}
