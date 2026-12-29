<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Service;

use Mautic\LeadBundle\Entity\Company;
use Mautic\LeadBundle\Entity\Lead;
use Mautic\LeadBundle\Entity\LeadNote;
use Mautic\LeadBundle\Model\CompanyModel;
use Mautic\LeadBundle\Model\LeadModel;
use Mautic\LeadBundle\Model\NoteModel;

/**
 * Saves a chosen person as an ordinary Mautic contact and company. Existing contacts are never changed.
 */
final class LeadImporter
{
    public function __construct(
        private LeadModel $leads,
        private CompanyModel $companies,
        private NoteModel $notes,
    ) {
    }

    /**
     * @param array{name: string, domain: string}                                                       $company
     * @param array{email: string, firstname: string, lastname: string, position: string, source: string} $person
     *
     * @return string added, exists or blocked
     */
    public function add(array $company, array $person, string $industry): string
    {
        $existing = $this->leads->getRepository()->getContactsByEmail($person['email']);
        if ($existing) {
            return reset($existing)->getDoNotContact()->isEmpty() ? 'exists' : 'blocked';
        }

        $matches = $this->companies->checkForDuplicateCompanies(['companyname' => $company['name']]);
        $record  = $matches ? reset($matches) : new Company();
        if (!$matches) {
            $this->companies->setFieldValues($record, ['companyname' => $company['name'], 'companywebsite' => 'https://'.$company['domain']]);
            $this->companies->saveEntity($record);
        }

        $lead = new Lead();
        $this->leads->setFieldValues($lead, [
            'email'     => $person['email'],
            'firstname' => $person['firstname'],
            'lastname'  => $person['lastname'],
            'position'  => $person['position'],
            'company'   => $company['name'],
        ], false, false);
        $this->leads->saveEntity($lead);
        $this->companies->addLeadToCompany($record, $lead);
        $this->leads->modifyTags($lead, [Contacts::READY, 'sector-'.trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($industry)), '-')]);

        // Where the address was found, so it can be shown to the person if they ask.
        $note = new LeadNote();
        $note->setLead($lead);
        $note->setType('general');
        $note->setDateTime(new \DateTime());
        $note->setText('Found through Hunter on '.date('j M Y').'. Published at: '.htmlspecialchars($person['source'], ENT_QUOTES));
        $this->notes->saveEntity($note);

        return 'added';
    }
}
