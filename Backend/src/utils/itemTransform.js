import { info, warn } from './logger.js';

function transformLabelAttributeValue(valueObj) {
  const { data, attribute } = valueObj;
  if (!Array.isArray(data)) {
    if (typeof data === 'object' && data?.id) {
      return { id: data.id, name: data.name, color: data.color };
    }
    return data;
  }
  const labels = attribute?.settings?.labels || [];
  if (data.length === 0) {
    return data;
  }
  const firstItem = data[0];
  if (typeof firstItem === 'string') {
    const resolvedLabels = data.map((labelId) => {
      const label = labels.find((l) => l.id === labelId);
      return label ? { id: label.id, name: label.name, color: label.color } : labelId;
    });
    return resolvedLabels.length === 1 ? resolvedLabels[0] : resolvedLabels;
  }
  if (typeof firstItem === 'object' && firstItem.id) {
    return data.length === 1 ? data[0] : data;
  }
  return data;
}

export function transformValue(valueObj) {
  if (!valueObj || valueObj.data === undefined || valueObj.data === null) {
    return null;
  }

  const { data, attribute } = valueObj;
  const attributeType = attribute?.type;

  switch (attributeType) {
    case 'label':
      return transformLabelAttributeValue(valueObj);

    case 'reference':
    case 'members':
    case 'checklist':
    case 'attachments':
    case 'formula':
      return data;

    case 'source_folder':
      if (typeof data === 'object' && data.id) {
        return {
          id: data.id,
          name: data.name,
          board_id: data.board_id
        };
      }
      return data;

    case 'text':
    case 'longtext':
    case 'email':
    case 'number':
    case 'date':
    case 'checkbox':
    case 'created_by':
    case 'created_at':
    case 'updated_at':
    default:
      return data;
  }
}

function deriveAttributeKey(valueObj) {
  const rawName = valueObj.attribute?.name;
  const attributeId = valueObj.attribute?.id;
  if (typeof rawName === 'string' && rawName.trim()) {
    return rawName.trim();
  }
  if (attributeId != null && String(attributeId).trim() !== '') {
    return `__attr_${attributeId}`;
  }
  return null;
}

function applyTimeTrackingFromAttributeType(transformedData, valueObj, attributeKey) {
  if (transformedData._hasTimeTracking) return;
  const attrType = valueObj.attribute?.type;
  if (typeof attrType === 'string' && /time.?track/i.test(attrType)) {
    transformedData._hasTimeTracking = true;
    transformedData._timeTrackingKey = attributeKey;
    transformedData._timeTrackingAttributeId = valueObj.attribute?.id ?? null;
  }
}

function applyTimeTrackingFromStartedAtArray(transformedData, transformedValue, attributeKey, valueObj) {
  if (transformedData._hasTimeTracking) return;
  if (
    Array.isArray(transformedValue) &&
    transformedValue.length > 0 &&
    typeof transformedValue[0] === 'object' &&
    transformedValue[0] !== null &&
    'started_at' in transformedValue[0]
  ) {
    transformedData._hasTimeTracking = true;
    transformedData._timeTrackingKey = attributeKey;
    transformedData._timeTrackingAttributeId = valueObj.attribute?.id ?? null;
  }
}

function assignPrimaryDisplayName(transformedData, isoPlusItem, primaryAttributeValue) {
  const topLevelName = typeof isoPlusItem.name === 'string' && isoPlusItem.name.trim()
    ? isoPlusItem.name.trim()
    : null;
  const displayName = topLevelName || primaryAttributeValue || null;
  if (displayName) {
    transformedData._primaryValue = displayName;
  }
}

export function transformItemData(isoPlusItem) {
  if (!isoPlusItem || !isoPlusItem.values || !Array.isArray(isoPlusItem.values)) {
    warn('ItemTransform', 'Invalid item data - missing values array', {
      itemId: isoPlusItem?.id
    });
    return {};
  }

  const transformedData = {};
  let primaryAttributeValue = null;

  for (const valueObj of isoPlusItem.values) {
    if (valueObj.deleted) {
      continue;
    }

    const attributeKey = deriveAttributeKey(valueObj);
    if (!attributeKey) {
      continue;
    }

    try {
      applyTimeTrackingFromAttributeType(transformedData, valueObj, attributeKey);

      const transformedValue = transformValue(valueObj);

      if (transformedValue !== null && transformedValue !== undefined) {
        transformedData[attributeKey] = transformedValue;

        if (valueObj.attribute?.primary === true && typeof transformedValue === 'string' && transformedValue.trim()) {
          primaryAttributeValue = transformedValue.trim();
        }

        applyTimeTrackingFromStartedAtArray(transformedData, transformedValue, attributeKey, valueObj);
      }
    } catch (err) {
      warn('ItemTransform', 'Failed to transform value', {
        attributeKey,
        attributeType: valueObj.attribute?.type,
        error: err.message
      });
    }
  }

  assignPrimaryDisplayName(transformedData, isoPlusItem, primaryAttributeValue);

  return transformedData;
}

export function transformItems(items) {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.map(item => ({
    itemId: item.id,
    folderId: item.folder_id,
    data: transformItemData(item)
  }));
}

export function getValueFromTransformedItem(itemData, attributeName) {
  if (!itemData || typeof itemData !== 'object') {
    return null;
  }
  return itemData[attributeName] ?? null;
}

export function getLabelName(labelValue) {
  if (!labelValue) {
    return null;
  }

  if (typeof labelValue === 'string') {
    return labelValue;
  }

  if (Array.isArray(labelValue)) {
    const first = labelValue[0];
    if (typeof first === 'object' && first.name) {
      return first.name;
    }
    return String(first);
  }

  if (typeof labelValue === 'object' && labelValue.name) {
    return labelValue.name;
  }

  return null;
}

export function getLabelNames(labelValue) {
  if (!labelValue) {
    return [];
  }

  if (typeof labelValue === 'string') {
    return [labelValue];
  }

  if (Array.isArray(labelValue)) {
    return labelValue.map(item => {
      if (typeof item === 'object' && item.name) {
        return item.name;
      }
      return String(item);
    });
  }

  if (typeof labelValue === 'object' && labelValue.name) {
    return [labelValue.name];
  }

  return [];
}

export function getReferenceIds(refValue) {
  if (!refValue) {
    return [];
  }

  if (Array.isArray(refValue)) {
    return refValue.map(id => String(id));
  }

  return [String(refValue)];
}

export function getFirstReferenceId(refValue) {
  const ids = getReferenceIds(refValue);
  return ids.length > 0 ? ids[0] : null;
}

export function parseNumber(value) {
  if (value === null || value === undefined) {
    return 0;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    const normalized = value.replace(/[^0-9.-]/g, '');
    const parsed = parseFloat(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function parseDate(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    return isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export default {
  transformItemData,
  transformItems,
  getValueFromTransformedItem,
  getLabelName,
  getLabelNames,
  getReferenceIds,
  getFirstReferenceId,
  parseNumber,
  parseDate,
  transformValue
};

