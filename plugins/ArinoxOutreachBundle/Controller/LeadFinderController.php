<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Controller;

use Mautic\CoreBundle\Controller\CommonController;
use MauticPlugin\ArinoxOutreachBundle\Lead\HunterClient;
use MauticPlugin\ArinoxOutreachBundle\Service\LeadImporter;
use MauticPlugin\ArinoxOutreachBundle\Service\Settings;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Three steps: find companies, find their people, add the chosen ones. Only the last step saves anything.
 * What can be added is whatever the server itself found, kept in the session.
 */
final class LeadFinderController extends CommonController
{
    /** Names as Hunter spells them. */
    private const INDUSTRIES = [
        'Manufacturing', 'Software Development', 'IT Services and IT Consulting', 'Financial Services', 'Banking',
        'Insurance', 'Hospitals and Health Care', 'Medical Devices', 'Pharmaceutical Manufacturing',
        'Transportation, Logistics, Supply Chain and Storage', 'Warehousing and Storage', 'Truck Transportation',
        'Construction', 'Retail', 'Higher Education', 'Utilities', 'Oil and Gas', 'Automotive',
    ];

    private const SESSION           = 'arinox.outreach';
    private const COMPANIES_AT_ONCE = 5;
    private const PEOPLE_EACH       = 2;

    public function indexAction(Request $request, Settings $settings): Response
    {
        $this->allow('view');
        $problem   = null;
        $countries = [];
        try {
            $countries = $settings->countries();
            if (empty($settings->keys()['hunter_key'])) {
                $problem = 'Add your Hunter API key under Settings, Plugins, Arinox Outreach to search.';
            }
        } catch (\RuntimeException $e) {
            $problem = $e->getMessage();
        }

        return $this->delegateView([
            'viewParameters' => [
                'industries' => self::INDUSTRIES,
                'countries'  => $countries,
                'problem'    => $problem,
                'found'      => $request->getSession()->get(self::SESSION, []),
                'atOnce'     => self::COMPANIES_AT_ONCE,
            ],
            'contentTemplate' => '@ArinoxOutreach/LeadFinder/index.html.twig',
            'passthroughVars' => [
                'activeLink'    => '#arinox_outreach_index',
                'mauticContent' => 'arinoxOutreach',
                'route'         => $this->generateUrl('arinox_outreach_index'),
            ],
        ]);
    }

    public function searchAction(Request $request, Settings $settings, HunterClient $hunter): Response
    {
        return $this->step($request, function () use ($request, $settings, $hunter): void {
            $industry = (string) $request->request->get('industry');
            $country  = (string) $request->request->get('country');
            $city     = trim((string) $request->request->get('city'));
            if (!in_array($industry, self::INDUSTRIES, true) || !in_array($country, $settings->countries(), true)) {
                throw new \RuntimeException('Choose an industry and a country from the lists.');
            }

            $companies = $hunter->companies((string) ($settings->keys()['hunter_key'] ?? ''), $industry, $country, mb_substr($city, 0, 80));
            $request->getSession()->set(self::SESSION, [
                'industry' => $industry, 'country' => $country, 'city' => $city,
                'companies' => array_slice($companies, 0, 100), 'people' => null,
            ]);
        });
    }

    public function peopleAction(Request $request, Settings $settings, HunterClient $hunter): Response
    {
        return $this->step($request, function () use ($request, $settings, $hunter): void {
            $found  = $request->getSession()->get(self::SESSION, []);
            $chosen = array_intersect(
                array_column($found['companies'] ?? [], 'domain'),
                array_map('strval', $request->request->all('domains')),
            );
            if (!$chosen || count($chosen) > self::COMPANIES_AT_ONCE) {
                throw new \RuntimeException('Tick between 1 and '.self::COMPANIES_AT_ONCE.' companies.');
            }

            $key    = (string) ($settings->keys()['hunter_key'] ?? '');
            $names  = array_column($found['companies'], 'name', 'domain');
            $people = [];
            foreach ($chosen as $domain) {
                foreach ($hunter->people($key, $domain, self::PEOPLE_EACH) as $person) {
                    $people[] = $person + ['domain' => $domain, 'company' => $names[$domain]];
                }
                // Saved after each company, so credits already spent are not lost if a later one fails.
                $request->getSession()->set(self::SESSION, ['people' => $people] + $found);
            }
        });
    }

    public function addAction(Request $request, LeadImporter $importer): Response
    {
        return $this->step($request, function () use ($request, $importer): void {
            $found  = $request->getSession()->get(self::SESSION, []);
            $chosen = array_map('strval', $request->request->all('emails'));
            $counts = ['added' => 0, 'exists' => 0, 'blocked' => 0];
            foreach ($found['people'] ?? [] as $person) {
                if (in_array($person['email'], $chosen, true)) {
                    ++$counts[$importer->add(['name' => $person['company'], 'domain' => $person['domain']], $person, $found['industry'])];
                }
            }
            if (!array_sum($counts)) {
                throw new \RuntimeException('Tick at least one person.');
            }

            $request->getSession()->set(self::SESSION, ['people' => null] + $found);
            $this->say("Added {$counts['added']}. Already contacts: {$counts['exists']}. Blocked: {$counts['blocked']}.", 'notice');
        });
    }

    private function step(Request $request, callable $work): Response
    {
        $this->allow('create');
        if (!$this->isCsrfTokenValid('arinox_outreach', (string) $request->request->get('_token'))) {
            $this->say('The page had expired. Try again.', 'error');
        } else {
            try {
                $work();
            } catch (\RuntimeException|\InvalidArgumentException $e) {
                $this->say($e->getMessage(), 'error');
            }
        }

        return $this->redirectToRoute('arinox_outreach_index');
    }

    private function say(string $text, string $level): void
    {
        $this->addFlashMessage('arinox.outreach.flash', ['%message%' => $text], $level);
    }

    private function allow(string $action): void
    {
        if (!$this->security->isGranted('outreach:leads:'.$action)) {
            $this->throwAccessDenied();
        }
    }
}
