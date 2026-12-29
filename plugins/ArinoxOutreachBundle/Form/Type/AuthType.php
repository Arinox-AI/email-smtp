<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Form\Type;

use Symfony\Component\Form\AbstractType;
use Symfony\Component\Form\Extension\Core\Type\ChoiceType;
use Symfony\Component\Form\Extension\Core\Type\IntegerType;
use Symfony\Component\Form\Extension\Core\Type\PasswordType;
use Symfony\Component\Form\Extension\Core\Type\TextType;
use Symfony\Component\Form\FormBuilderInterface;
use Symfony\Component\OptionsResolver\OptionsResolver;

/**
 * The Hunter key and the mailbox that replies arrive in. Mautic stores these encrypted.
 *
 * @extends AbstractType<array<mixed>>
 */
final class AuthType extends AbstractType
{
    public function buildForm(FormBuilderInterface $builder, array $options): void
    {
        $text = static fn (string $label, string $help = ''): array => [
            'label'      => $label,
            'label_attr' => ['class' => 'control-label'],
            'attr'       => ['class' => 'form-control'],
            'help'       => $help,
            'required'   => false,
        ];
        $secret = static fn (string $label): array => $text($label) + ['always_empty' => false];

        $builder->add('hunter_key', PasswordType::class, $secret('Hunter API key'));
        $builder->add('imap_host', TextType::class, $text('Reply mailbox: IMAP host', 'For Google Workspace: imap.gmail.com'));
        $builder->add('imap_port', IntegerType::class, $text('Reply mailbox: port', 'Usually 993'));
        $builder->add('imap_security', ChoiceType::class, $text('Reply mailbox: security') + [
            'choices'     => ['SSL (port 993)' => 'ssl', 'STARTTLS (port 143)' => 'tls', 'None (test servers only)' => 'none'],
            'placeholder' => false,
        ]);
        $builder->add('imap_user', TextType::class, $text('Reply mailbox: username'));
        $builder->add('imap_password', PasswordType::class, $secret('Reply mailbox: password or app password'));
        $builder->add('imap_folders', TextType::class, $text('Reply mailbox: folders to read', 'Comma separated. Include spam, for example INBOX,[Gmail]/Spam'));
    }

    public function configureOptions(OptionsResolver $resolver): void
    {
        $resolver->setDefined(['integration']);
    }
}
