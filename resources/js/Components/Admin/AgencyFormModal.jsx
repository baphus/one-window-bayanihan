import { useState } from 'react';
import { useForm } from '@inertiajs/react';
import InputError from '@/Components/InputError';
import LogoUpload from '../LogoUpload';
import AgencyMapView from '@/Components/AgencyMapView';
import { parseGoogleMapsUrl } from '@/lib/maps';
import { agencyFormSchema } from '@/Schemas/adminSchemas';
import useClientValidation from '@/Hooks/useClientValidation';
import useSessionDraft from '@/Hooks/useSessionDraft';
import DraftControls from '@/Components/DraftControls';
import { usePage } from '@inertiajs/react';
import { useMemo } from 'react';
import AddressDropdowns from '@/Components/AddressDropdowns';

function parseContactInfo(contactInfo) {
  const fields = {
    contact_address: '',
    contact_tel: '',
    contact_email: '',
  };

  const rawContactInfo = String(contactInfo || '');
  const lines = rawContactInfo.split(/\r\n|\r|\n/);
  const labels = /^(Address|Contact|Phone|Tel|Telephone|Email):\s*(.*)$/i;
  const parsed = [];
  const seenFields = new Set();
  let currentField = null;
  let hasUnmatchedContent = false;
  let hasDuplicateField = false;

  lines.forEach((line) => {
    const match = line.match(labels);
    if (match) {
      currentField = {
        address: 'contact_address',
        contact: 'contact_tel',
        phone: 'contact_tel',
        tel: 'contact_tel',
        telephone: 'contact_tel',
        email: 'contact_email',
      }[match[1].toLowerCase()];
      hasDuplicateField = hasDuplicateField || seenFields.has(currentField);
      seenFields.add(currentField);
      parsed.push({ field: currentField, value: match[2] });
    } else if (currentField === 'contact_address') {
      parsed[parsed.length - 1].value += `\n${line}`;
    } else if (currentField && line.trim()) {
      hasUnmatchedContent = true;
    } else if (line.trim()) {
      hasUnmatchedContent = true;
      currentField = null;
    }
  });

  if (parsed.length === 0 || hasUnmatchedContent || hasDuplicateField) {
    fields.contact_address = rawContactInfo;
    return fields;
  }

  parsed.forEach(({ field, value }) => {
    fields[field] = value.trim();
  });

  return fields;
}

export default function AgencyFormModal({ agency, onClose, onBypass }) {
  const isEdit = !!agency;
  const contactFields = parseContactInfo(agency?.contact_info);
  const defaults = useMemo(() => ({
    name: agency?.name ?? '',
    short: agency?.short ?? '',
    description: agency?.description ?? '',
    contact_info: agency?.contact_info ?? '',
    ...contactFields,
    street_address: agency?.street_address ?? '',
    region: agency?.region ?? '',
    province: agency?.province ?? '',
    city_municipality: agency?.city_municipality ?? '',
    barangay: agency?.barangay ?? '',
    logo_url: agency?.logo_url ?? '',
    location_query: agency?.location_query ?? '',
    latitude: agency?.latitude ?? null,
    longitude: agency?.longitude ?? null,
    map_link: agency?.map_link ?? '',
    is_active: agency?.is_active ?? true,
  }), [agency]);
  const { data, setData, post, patch, transform, processing, errors, setError, clearErrors } = useForm(defaults);
  const { auth } = usePage().props;
  const draft = useSessionDraft({ userId: auth?.user?.id, formKey: 'admin.agency', recordId: agency?.id ?? 'create', data, setData, defaults, fields: ['name', 'short', 'description', 'contact_info', 'contact_tel', 'contact_email', 'street_address', 'region', 'province', 'city_municipality', 'barangay', 'location_query', 'latitude', 'longitude', 'map_link'], shapes: { latitude: null, longitude: null } });

  const [mapPreview, setMapPreview] = useState(null);

  const { validate } = useClientValidation(agencyFormSchema, data, setError);
  const originalContactInfo = agency?.contact_info ?? '';
  const isContactUnchanged = data.contact_tel === contactFields.contact_tel
    && data.contact_email === contactFields.contact_email;

  function handleMapLinkChange(value) {
    setData('map_link', value);
    const parsed = parseGoogleMapsUrl(value);
    if (parsed.isParseable && parsed.lat != null && parsed.lng != null) {
      setMapPreview(`📍 ${parsed.lat.toFixed(6)}, ${parsed.lng.toFixed(6)}`);
    } else if (parsed.isParseable && parsed.query) {
      setMapPreview(`📍 ${parsed.query}`);
    } else if (value && value.trim()) {
      setMapPreview('🔗 Short URL — will show as link');
    } else {
      setMapPreview(null);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    onBypass?.();
    clearErrors();
    if (!validate()) {
      if (!agencyFormSchema.shape.contact_email.safeParse(data.contact_email).success) {
        document.getElementById('agency-contact-email')?.focus();
      }
      return;
    }
    if (!isEdit && (!data.region || !data.city_municipality || !data.barangay)) {
      if (!data.region) setError('region', 'Region is required.');
      if (!data.city_municipality) setError('city_municipality', 'City/Municipality is required.');
      if (!data.barangay) setError('barangay', 'Barangay is required.');
      return;
    }
    transform((formData) => {
      const payload = { ...formData };
      if (isEdit && isContactUnchanged && !data.region) {
        delete payload.contact_address;
        delete payload.contact_tel;
        delete payload.contact_email;
        payload.contact_info = originalContactInfo;
      }
      if (isEdit && data.logo_url instanceof File) {
        payload._method = 'patch';
      }
      return payload;
    });
    if (isEdit) {
      if (data.logo_url instanceof File) {
        post(route('admin.agencies.update', agency.id), { onSuccess: () => { draft.onSuccess(); onClose?.(); }, forceFormData: true });
      } else {
        patch(route('admin.agencies.update', agency.id), { onSuccess: () => { draft.onSuccess(); onClose?.(); } });
      }
    } else {
      post(route('admin.agencies.store'), { onSuccess: () => { draft.onSuccess(); onClose?.(); } });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-surface-bright rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto owb-modal-animate" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-slate-900">{isEdit ? 'Edit Agency' : 'New Agency'}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">&times;</button>
        </div>
        <form onSubmit={handleSubmit} className="px-6 py-4 space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700">Name *</label>
            <input type="text" value={data.name} onChange={(e) => setData('name', e.target.value)} className="mt-1 block w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm" required maxLength={255} />
            <InputError message={errors.name} className="mt-1" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Short Name *</label>
            <input type="text" value={data.short} onChange={(e) => setData('short', e.target.value)} className="mt-1 block w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm" required maxLength={50} />
            <InputError message={errors.short} className="mt-1" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Description</label>
            <textarea rows={3} value={data.description} onChange={(e) => setData('description', e.target.value)} className="mt-1 block w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm" />
            <InputError message={errors.description} className="mt-1" />
          </div>
          <div className="space-y-3">
            <p className="text-sm font-semibold text-slate-700">Contact Information</p>
            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold text-slate-700">Office Address</legend>
              {isEdit && !data.region && contactFields.contact_address && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Legacy address: {contactFields.contact_address}. Select a structured address to replace it.
                </p>
              )}
              <AddressDropdowns
                values={{ ...data, street: data.street_address }}
                errors={errors}
                emitNames
                onChange={(field, value) => {
                  if (typeof field === 'object') {
                    setData((current) => ({ ...current, ...field }));
                  } else {
                    setData(field === 'street' ? 'street_address' : field, value);
                  }
                }}
              />
            </fieldset>
            <div>
              <label className="block text-sm font-medium text-slate-700">Tel</label>
              <input type="text" value={data.contact_tel} onChange={(e) => setData('contact_tel', e.target.value)} className="mt-1 block w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm" />
              <InputError message={errors.contact_tel} className="mt-1" />
            </div>
            <div>
              <label htmlFor="agency-contact-email" className="block text-sm font-medium text-slate-700">Email</label>
              <input id="agency-contact-email" type="email" value={data.contact_email} onChange={(e) => { setData('contact_email', e.target.value); clearErrors('contact_email'); }} onInvalid={(e) => { e.preventDefault(); setError('contact_email', 'Must be a valid email address.'); e.currentTarget.focus(); }} aria-invalid={Boolean(errors.contact_email)} aria-describedby={errors.contact_email ? 'agency-contact-email-error' : undefined} className="mt-1 block w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm" />
              <InputError id="agency-contact-email-error" message={errors.contact_email} className="mt-1" />
            </div>
            <InputError message={errors.contact_info} className="mt-1" />
          </div>
          <LogoUpload
            currentLogoUrl={data.logo_url}
            onChange={(file) => setData('logo_url', file)}
          />
          <InputError message={errors.logo_url} className="mt-1" />
          <div>
            <label className="block text-sm font-medium text-slate-700">Google Maps Location Link</label>
            <input
              type="url"
              value={data.map_link}
              onChange={(e) => handleMapLinkChange(e.target.value)}
              placeholder="Paste Google Maps share link..."
              className="mt-1 block w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm"
              maxLength={2048}
            />
            {mapPreview && (
              <p className="mt-1 text-xs text-slate-500">{mapPreview}</p>
            )}
            <div className="mt-2">
              <AgencyMapView
                mapLink={data.map_link}
                latitude={data.latitude}
                longitude={data.longitude}
                locationQuery={data.location_query}
                agencyName={data.name || 'Agency'}
                embedHeight="180px"
              />
            </div>
            <InputError message={errors.map_link} className="mt-1" />
          </div>
          {isEdit && !agency.is_default && (
            <div className="flex items-center gap-2">
              <input type="checkbox" id="is_active" checked={data.is_active} onChange={(e) => setData('is_active', e.target.checked)} className="rounded border-slate-300" />
              <label htmlFor="is_active" className="text-sm text-slate-700">Active</label>
            </div>
          )}
          {isEdit && agency.is_default && (
            <p className="text-xs font-medium text-on-warning-container bg-warning-container border border-warning/20 rounded-md px-3 py-2">
              Default agencies must stay active.
            </p>
          )}
          <DraftControls status={draft.status} onClear={draft.clear} />
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50">Cancel</button>
            <button type="submit" disabled={processing} className="px-4 py-2 text-sm font-medium text-white bg-primary rounded-md hover:bg-primary-container disabled:opacity-50">
              {isEdit ? 'Update' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
