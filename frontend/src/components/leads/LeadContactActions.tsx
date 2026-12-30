import { Mail, MessageCircle, Phone, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { inboxLink } from '../../utils/inboxLink';

const channels = [
  { key: 'CALL', label: 'Call customer', icon: Phone },
  { key: 'WHATSAPP', label: 'WhatsApp', icon: MessageCircle },
  { key: 'SMS', label: 'SMS', icon: Smartphone },
  { key: 'EMAIL', label: 'Email', icon: Mail },
] as const;

export function LeadContactActions({ leadId }: { leadId: string }) {
  return <nav aria-label="Contact customer" className="flex flex-wrap gap-2">
    {channels.map(({ key, label, icon: Icon }) =>
      <Link key={key} to={inboxLink(leadId, key)} className="button-secondary px-3! py-2! text-xs!">
        <Icon size={15} /> {label}
      </Link>)}
  </nav>;
}
